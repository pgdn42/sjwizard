import { useState, useMemo, useEffect, useRef } from "react";
import type { User } from "firebase/auth";
import type { CopyConfig, FormData } from "../types";
import type { UserSettings } from "../types";
import { buildStringFromTemplate, getCaretCoordinates } from "../utils";
import { ManageButtonsTab } from "./ManageButtonsTab";
import { moduleNames, allModuleParts } from "../data/templateFields";
import { FieldPickerPopover } from "./FieldPickerPopover";
import type { AssistConfig } from "../assist/types";
import {
  getAssistConfig,
  hasHostPermission,
  requestHostPermission,
  setAssistConfig,
  subscribePermissions,
} from "../sync/assistConfig";
import { AssistError, createSjRagClient } from "../assist/sjRagClient";

// --- Placeholder Data for Live Preview ---
const placeholderData: FormData = {
  ersattning: {
    caseNumber: "1-23456789",
    decision: "50%",
    trainNumber: "42",
    departureDate: "2025-08-17T20:12",
    departureStation: "Stockholm C",
    arrivalStation: "Göteborg C",
    delay: "65",
    producer: "SJ",
    subCases: [
      { 
        id: "sc-1",
        caseNumbers: ["SC-1"], 
        decision: "50%", 
        delay: "65", 
        trainNumber: "99", 
        departureDate: "2025-08-17T14:30", 
        departureStation: "Stockholm C", 
        arrivalStation: "Uppsala C", 
        producer: "SJ",
        caseNumber: "SC-1"
      },
      { 
        id: "sc-2",
        caseNumbers: ["SC-2"], 
        decision: "100%", 
        delay: "125", 
        trainNumber: "100", 
        departureDate: "2025-08-18T10:00", 
        departureStation: "Malmö C", 
        arrivalStation: "Lund C", 
        producer: "Öresundståg",
        caseNumber: "SC-2"
      },
    ],
  },
  merkostnader: {
    caseNumber: "1-98765432",
    category: "Mat",
    decision: "Godkänd",
    compensation: "150",
    subCases: [
      { id: "sc-m1", caseNumber: "SC-M1", compensation: "100", decision: "Godkänd", category: "Mat" },
      { id: "sc-m2", caseNumber: "SC-M2", compensation: "50", decision: "Godkänd", category: "Transport" },
    ],
  },
  ticket: { bookingNumber: "ABC1234", cardNumber: "1234", cost: "599" },
  notes: {
    bookingNumber: "XYZ987",
    newBookingNumber: "NEW567",
    extraNote: "Extra info",
    notesContent: "This is a note.",
  },
  templates: { selectedTemplate: "", templateContent: "" }
};

// --- Assistant tab ---
//
// The sj-rag address and key are per machine and secret, so this tab keeps
// entirely to itself: it reads and writes chrome.storage.local through
// assistConfig and never touches internalSettings, onSave or the modal's
// Save buttons, which all end up in Firestore.

/** The only hosts plain http is accepted for: the user's own machine. */
const LOCAL_HOSTS = new Set(["127.0.0.1", "localhost"]);
// URL has already lowercased the host and punycoded anything non-ASCII, so a
// name is letters, digits, dots and hyphens; IPv6 literals keep their brackets.
const VALID_HOSTNAME = /^(?:[a-z0-9-]+(?:\.[a-z0-9-]+)*|\[[0-9a-f:.]+\])$/;

/**
 * The typed address as a bare origin, or why it can't be one. The server is
 * addressed by origin alone - the client appends the paths, and Chrome grants
 * the permission per origin - so a path, query or login in the address is a
 * mistake worth pointing out rather than quietly dropping. Anything reachable
 * from outside the machine has to be https, since the key travels with every
 * call.
 */
function normalizeServerUrl(input: string): { baseUrl: string } | { error: string } {
  const trimmed = input.trim();
  if (!trimmed) return { error: "Enter the sj-rag address." };

  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    return { error: "That isn't a valid address, e.g. https://host.ts.net." };
  }
  // URL happily parses hosts like "*" or "*.ts.net", and the origin pattern
  // built from one would ask Chrome for every site under it. Only a plain
  // host name or an IP literal names a single server.
  if (!VALID_HOSTNAME.test(url.hostname)) {
    return { error: "That isn't a valid address, e.g. https://host.ts.net." };
  }
  const httpAllowed = url.protocol === "http:" && LOCAL_HOSTS.has(url.hostname);
  if (url.protocol !== "https:" && !httpAllowed) {
    return { error: "Use https. Plain http only works for 127.0.0.1 or localhost." };
  }
  if (url.username || url.password || url.search || url.hash || url.pathname !== "/") {
    return { error: "Enter just the server's address, with no path, e.g. https://host.ts.net." };
  }
  // origin carries no trailing slash, which is how the config stores it.
  return { baseUrl: url.origin };
}

interface CheckLine {
  ok: boolean;
  text: string;
}

interface ConnectionTest {
  /** Set when Chrome hasn't granted the typed address yet. */
  permissionNote: string | null;
  health: CheckLine | null;
  key: CheckLine | null;
}

const errorText = (error: unknown) =>
  error instanceof AssistError ? error.info.message : "Unexpected error talking to sj-rag.";

function AssistantSettingsTab() {
  const [saved, setSaved] = useState<AssistConfig | null>(null);
  const [baseUrlInput, setBaseUrlInput] = useState("");
  const [apiKeyInput, setApiKeyInput] = useState("");
  const [showKey, setShowKey] = useState(false);
  /** Whether Chrome has granted the saved server; null while unknown or unsaved. */
  const [granted, setGranted] = useState<boolean | null>(null);
  const [message, setMessage] = useState<CheckLine | null>(null);
  const [busy, setBusy] = useState(false);
  const [testing, setTesting] = useState(false);
  const [test, setTest] = useState<ConnectionTest | null>(null);
  // The tab unmounts when another tab is picked; late results are dropped.
  const alive = useRef(true);

  useEffect(() => {
    alive.current = true;
    getAssistConfig().then((config) => {
      if (!alive.current) return;
      setSaved(config);
      // Only fill fields the agent hasn't started typing into.
      setBaseUrlInput((prev) => (prev === "" ? config?.baseUrl ?? "" : prev));
      setApiKeyInput((prev) => (prev === "" ? config?.apiKey ?? "" : prev));
    });
    return () => {
      alive.current = false;
    };
  }, []);

  // The grant can change outside this tab (chrome://extensions, or another
  // panel's Grant access), so it is re-checked whenever Chrome says so.
  const savedBaseUrl = saved?.baseUrl ?? null;
  useEffect(() => {
    if (!savedBaseUrl) {
      setGranted(null);
      return;
    }
    let current = true;
    const check = () => {
      hasHostPermission(savedBaseUrl).then((ok) => {
        if (current) setGranted(ok);
      });
    };
    check();
    const unsubscribe = subscribePermissions(check);
    return () => {
      current = false;
      unsubscribe();
    };
  }, [savedBaseUrl]);

  /** The inputs as a config, or null after showing why they can't be one. */
  const readInputs = (): AssistConfig | null => {
    const url = normalizeServerUrl(baseUrlInput);
    if ("error" in url) {
      setMessage({ ok: false, text: url.error });
      return null;
    }
    const apiKey = apiKeyInput.trim();
    if (!apiKey) {
      setMessage({ ok: false, text: "Enter the API key." });
      return null;
    }
    return { baseUrl: url.baseUrl, apiKey };
  };

  const handleSave = async () => {
    const config = readInputs();
    if (!config) return;
    // Chrome only prompts while this click is still the current user gesture,
    // and the first await gives it away. So the request starts here, before
    // anything is awaited, and the save runs alongside it. A denial still
    // saves: the address is right, only the grant is missing, and Grant access
    // below can ask again.
    const permission = requestHostPermission(config.baseUrl);
    setBusy(true);
    setMessage(null);
    try {
      await setAssistConfig(config);
    } catch (error) {
      console.warn("SJ Wizard: could not save the assistant settings.", error);
      await permission;
      if (!alive.current) return;
      setBusy(false);
      setMessage({ ok: false, text: "Couldn't save the settings. Try again." });
      return;
    }
    const ok = await permission;
    if (!alive.current) return;
    setBusy(false);
    setSaved(config);
    setBaseUrlInput(config.baseUrl);
    setApiKeyInput(config.apiKey);
    setGranted(ok);
    setMessage({ ok: true, text: "Saved." });
  };

  const handleGrant = () => {
    if (!saved) return;
    // First statement of the click, for the same gesture reason as Save.
    requestHostPermission(saved.baseUrl).then((ok) => {
      if (alive.current) setGranted(ok);
    });
  };

  const handleTest = async () => {
    const config = readInputs();
    if (!config) return;
    setMessage(null);
    setTesting(true);
    setTest({ permissionNote: null, health: null, key: null });

    const permitted = await hasHostPermission(config.baseUrl);
    const permissionNote = permitted
      ? null
      : "Chrome access isn't granted for this address yet, so the test may fail. Save to allow it.";
    const client = createSjRagClient(config);

    let health: CheckLine;
    let reached = true;
    try {
      const capabilities = await client.health();
      health = capabilities.ok
        ? { ok: true, text: `Server up (${capabilities.features.join(", ")}).` }
        : { ok: false, text: "The server answered but reports it isn't ready." };
    } catch (error) {
      // With nothing answering there is no point waiting on the key check too.
      const kind = error instanceof AssistError ? error.kind : null;
      reached = kind !== "unreachable" && kind !== "timeout";
      health = { ok: false, text: errorText(error) };
    }
    if (!alive.current) return;
    setTest({ permissionNote, health, key: null });

    let key: CheckLine;
    if (!reached) {
      key = { ok: false, text: "Not checked: the server wasn't reached." };
    } else {
      try {
        await client.checkKey();
        key = { ok: true, text: "Key accepted." };
      } catch (error) {
        key = { ok: false, text: errorText(error) };
      }
    }
    if (!alive.current) return;
    setTest({ permissionNote, health, key });
    setTesting(false);
  };

  const handleRemove = async () => {
    if (!window.confirm("Remove the sj-rag address and key from this computer?")) return;
    setBusy(true);
    try {
      await setAssistConfig(null);
    } catch (error) {
      console.warn("SJ Wizard: could not remove the assistant settings.", error);
      if (!alive.current) return;
      setBusy(false);
      setMessage({ ok: false, text: "Couldn't remove the settings. Try again." });
      return;
    }
    if (!alive.current) return;
    setBusy(false);
    setSaved(null);
    setBaseUrlInput("");
    setApiKeyInput("");
    setTest(null);
    setMessage({ ok: true, text: "Removed." });
  };

  const lineStyle = (line: CheckLine) => ({
    margin: 0,
    color: line.ok ? "var(--color-text)" : "#c93a3a",
  });

  return (
    <div className="assistant-settings-tab" style={{ display: "flex", flexDirection: "column", gap: "10px" }}>
      <p style={{ margin: 0 }}>
        The address and API key of your sj-rag server. They stay on this computer and are never synced.
      </p>

      <label style={{ display: "flex", flexDirection: "column", gap: "4px" }}>
        Server address
        <input
          type="url"
          name="assistant-base-url"
          value={baseUrlInput}
          onChange={(e) => setBaseUrlInput(e.target.value)}
          placeholder="https://host.ts.net"
          autoComplete="off"
          spellCheck={false}
        />
      </label>

      <div style={{ display: "flex", flexDirection: "column", gap: "4px" }}>
        <label htmlFor="assistant-api-key">API key</label>
        <div style={{ display: "flex", gap: "5px" }}>
          <input
            id="assistant-api-key"
            type={showKey ? "text" : "password"}
            name="assistant-api-key"
            value={apiKeyInput}
            onChange={(e) => setApiKeyInput(e.target.value)}
            autoComplete="off"
            spellCheck={false}
            style={{ flex: 1 }}
          />
          <button type="button" className="button-text-small" onClick={() => setShowKey((v) => !v)}>
            {showKey ? "Hide" : "Show"}
          </button>
        </div>
      </div>

      <div style={{ display: "flex", gap: "5px" }}>
        <button type="button" onClick={handleSave} disabled={busy}>Save</button>
        <button type="button" onClick={handleTest} disabled={busy || testing}>Test connection</button>
        <button type="button" onClick={handleRemove} disabled={busy || !saved} style={{ marginLeft: "auto" }}>
          Remove
        </button>
      </div>

      {message && (
        <p className="assistant-settings-message" role="status" style={lineStyle(message)}>
          {message.text}
        </p>
      )}

      {saved && granted === false && (
        <div className="assistant-settings-permission" style={{ display: "flex", alignItems: "center", gap: "10px" }}>
          <span style={{ color: "#c93a3a" }}>Chrome access not granted</span>
          <button type="button" className="button-text-small" onClick={handleGrant}>Grant access</button>
        </div>
      )}
      {saved && granted === true && (
        <p className="assistant-settings-permission" style={{ margin: 0 }}>
          Chrome access granted for {saved.baseUrl}
        </p>
      )}

      {test && (
        <div className="assistant-settings-test" style={{ display: "flex", flexDirection: "column", gap: "4px" }}>
          {test.permissionNote && <p style={{ margin: 0 }}>{test.permissionNote}</p>}
          <p className="assistant-settings-health" style={test.health ? lineStyle(test.health) : { margin: 0 }}>
            Server: {test.health ? test.health.text : "checking..."}
          </p>
          <p className="assistant-settings-key" style={test.key ? lineStyle(test.key) : { margin: 0 }}>
            API key: {test.key ? test.key.text : "checking..."}
          </p>
        </div>
      )}
    </div>
  );
}

interface SettingsModalProps {
  isOpen: boolean;
  onClose: () => void;
  userSettings: UserSettings;
  /** Gets the modules whose buttons were edited, and only those. */
  onSave: (changed: CopyConfig) => void;
  currentUser: User | null;
  onLogout: () => void;
}

export function SettingsModal({
  isOpen,
  onClose,
  userSettings,
  onSave,
  currentUser,
  onLogout,
}: SettingsModalProps) {
  const [activeTab, setActiveTab] = useState("account");
  const [previewMode, setPreviewMode] = useState<"multi" | "single">("multi");
  const [internalSettings, setInternalSettings] = useState<UserSettings>(userSettings);
  /** What the edits started from, or were last saved as. */
  const [baseline, setBaseline] = useState<UserSettings>(userSettings);
  const [selectedModule, setSelectedModule] = useState<keyof CopyConfig>("ersattning");
  const [selectedButtonIndex, setSelectedButtonIndex] = useState(0);

  // Field Picker State
  const [isFieldPickerOpen, setFieldPickerOpen] = useState(false);
  const [popoverPosition, setPopoverPosition] = useState({ top: 0, left: 0 });
  const [triggerPosition, setTriggerPosition] = useState(0);
  const textareaRef = useRef<HTMLTextAreaElement>(null);


  
  // --- Flatten Options for the Picker ---
const allFieldsAsOptions = useMemo(() => {
    const options: { value: string; label: string }[] = [];
    
    // 1. Standard Fields
    for (const moduleId in allModuleParts) {
      const moduleName = moduleNames[moduleId] || "Unknown Module";
      const parts = allModuleParts[moduleId as keyof typeof allModuleParts];
      for (const fieldId in parts) {
        options.push({
          value: `${moduleId}.${fieldId}`,
          label: `${moduleName}: ${parts[fieldId].label}`,
        });
      }
    }
    
    // 2. Ersättning Underärende Fields
    const evfPrefix = "underarende.ersattning";
    options.push({ value: `${evfPrefix}.decision`, label: "Underärende (EVF): Beslut" });
    options.push({ value: `${evfPrefix}.trainNumber`, label: "Underärende (EVF): Tågnummer" });
    options.push({ value: `${evfPrefix}.delay`, label: "Underärende (EVF): Försening" });
    options.push({ value: `${evfPrefix}.departureDate`, label: "Underärende (EVF): Avgångsdatum" });
    options.push({ value: `${evfPrefix}.departureDateWithTime`, label: "Underärende (EVF): Avgångsdatum med tid" });
    options.push({ value: `${evfPrefix}.departureStation`, label: "Underärende (EVF): Från" });
    options.push({ value: `${evfPrefix}.arrivalStation`, label: "Underärende (EVF): Till" });

    // 3. Merkostnad Underärende Fields
    const mkPrefix = "underarende.merkostnader";
    options.push({ value: `${mkPrefix}.caseNumber`, label: "Underärende (MK): Ärendenummer" });
    options.push({ value: `${mkPrefix}.category`, label: "Underärende (MK): Kategori" });
    options.push({ value: `${mkPrefix}.decision`, label: "Underärende (MK): Beslut" });
    options.push({ value: `${mkPrefix}.compensation`, label: "Underärende (MK): Ersättning" });
    
    return options;
  }, []);

  // Filled when the modal opens and then left alone: userSettings also changes
  // when a layout is saved or another panel saves, and following it here threw
  // away whatever was being edited.
  useEffect(() => {
    if (!isOpen) return;
    setInternalSettings(userSettings);
    setBaseline(userSettings);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen]);

  const changedButtons = useMemo(() => {
    const changed: CopyConfig = {};
    for (const [module, buttons] of Object.entries(internalSettings.copyConfig)) {
      if (JSON.stringify(buttons) !== JSON.stringify(baseline.copyConfig[module])) {
        changed[module] = buttons;
      }
    }
    return changed;
  }, [internalSettings, baseline]);
  const hasChanges = Object.keys(changedButtons).length > 0;

  // Reset button selection when module changes
  useEffect(() => {
    setSelectedButtonIndex(0);
  }, [selectedModule]);

  const currentButtons = useMemo(
    () => internalSettings.copyConfig[selectedModule] || [],
    [internalSettings, selectedModule]
  );

  const editingButton = useMemo(
    () => currentButtons[selectedButtonIndex],
    [currentButtons, selectedButtonIndex]
  );

  // Safe fallback to empty string if template is undefined
  const currentTemplate = typeof editingButton?.template === 'string' ? editingButton.template : "";

const activePlaceholderData = useMemo(() => {
    if (previewMode === "multi") {
      return placeholderData;
    } else {
      // Create a deep copy and empty the subcases to simulate "Single Case" mode
      const singleData = JSON.parse(JSON.stringify(placeholderData));
      singleData.ersattning.subCases = [];
      singleData.merkostnader.subCases = [];
      return singleData;
    }
  }, [previewMode]);

    // Live Preview
  const previewText = useMemo(() => {
    return buildStringFromTemplate(
      currentTemplate,
      activePlaceholderData as FormData // Use the toggled data here
    );
  }, [currentTemplate, activePlaceholderData]);

  if (!isOpen) return null;

  // --- Handlers ---

  const handleTemplateChange = (newText: string) => {
    const newButtons = [...currentButtons];
    if (newButtons[selectedButtonIndex]) {
      newButtons[selectedButtonIndex] = {
        ...newButtons[selectedButtonIndex],
        template: newText,
      };
    }

    setInternalSettings((prev) => ({
      ...prev,
      copyConfig: {
        ...prev.copyConfig,
        [selectedModule]: newButtons,
      },
    }));

    // Trigger Logic for '@'
    if (textareaRef.current) {
      const textarea = textareaRef.current;
      const cursorPos = textarea.selectionStart;
      const lastChar = newText[cursorPos - 1];

      if (lastChar === "@") {
        setTriggerPosition(cursorPos);
        const coords = getCaretCoordinates(textarea, cursorPos);
        
        // Check if popover would overflow right edge of viewport
        const popoverWidth = 300; // Width from CSS
        const viewportWidth = window.innerWidth;
        const wouldOverflow = coords.left + popoverWidth > viewportWidth;
        
        // Position relative to viewport (since modal is fixed)
        // If would overflow, align right edge of popover with cursor position
        const leftPos = wouldOverflow ? coords.left - popoverWidth : coords.left;
        
        setPopoverPosition({ top: coords.top + 20, left: leftPos }); 
        setFieldPickerOpen(true);
      }
    }
  };

  const handleFieldSelect = (selectedValue: string) => {
    if (!textareaRef.current) return;
    const textarea = textareaRef.current;
    const originalContent = currentTemplate;
    const placeholder = `{${selectedValue}}`;

    // Replace the '@' with the placeholder
    const newContent =
      originalContent.slice(0, triggerPosition - 1) +
      placeholder +
      originalContent.slice(triggerPosition);

    handleTemplateChange(newContent);
    setFieldPickerOpen(false);

    // Reset focus and cursor position
    setTimeout(() => {
      textarea.focus();
      const newCursorPos = triggerPosition - 1 + placeholder.length;
      textarea.setSelectionRange(newCursorPos, newCursorPos);
    }, 0);
  };

const insertLoop = (type: "ersattning" | "merkostnader") => {
    // Inserts a pre-formatted loop block with the new explicit syntax
    let content = "";
    if (type === "ersattning") {
        content = `\n{{#loop_ersattning}}\n{loop.ersattning.decision} ({loop.ersattning.trainNumber})\n{{/loop}}\n`;
    } else {
        content = `\n{{#loop_merkostnader}}\n{loop.merkostnader.category}: {loop.merkostnader.compensation}\n{{/loop}}\n`;
    }
    handleTemplateChange(currentTemplate + content);
  };
  const insertIfBlock = () => {
    const content = `{{#if_has_subcases}}\n...\n{{else}}\n...\n{{/if}}\n`;
    handleTemplateChange(currentTemplate + content);
  };

  const handleSave = () => {
    onSave(changedButtons);
    setBaseline(internalSettings);
  };
  const handleSaveAndClose = () => { handleSave(); onClose(); };
  const handleClose = () => {
    if (hasChanges && window.confirm("Unsaved changes. Close?")) onClose();
    else if (!hasChanges) onClose();
  };

  return (
    <>
      <div className="modal-overlay" onClick={handleClose}>
        <div className="modal-content" onClick={(e) => e.stopPropagation()}>
          <h2>Settings</h2>

          <div className="modal-tabs">
            <button className={`tab-button ${activeTab === "account" ? "active" : ""}`} onClick={() => setActiveTab("account")}>Account</button>
            <button className={`tab-button ${activeTab === "templates" ? "active" : ""}`} onClick={() => setActiveTab("templates")}>Copy Templates</button>
            <button className={`tab-button ${activeTab === "buttons" ? "active" : ""}`} onClick={() => setActiveTab("buttons")}>Manage Buttons</button>
            <button className={`tab-button ${activeTab === "assistant" ? "active" : ""}`} onClick={() => setActiveTab("assistant")}>Assistant</button>
          </div>

          <div className="modal-tab-content">
            {activeTab === "account" && (
              <div className="account-tab">
                <p><strong>Logged in as:</strong> {currentUser?.email}</p>
                <button onClick={() => { onLogout(); onClose(); }} className="button-logout">Logout</button>
              </div>
            )}

            {activeTab === "templates" && (
              <div style={{ display: 'flex', flexDirection: 'column', height: '100%', gap: '10px' }}>
                {/* Selectors */}
                <div style={{ display: "flex", gap: "10px" }}>
                  <select style={{ flex: 1 }} value={selectedModule} onChange={(e) => setSelectedModule(e.target.value as keyof CopyConfig)}>
                    {Object.keys(moduleNames).map((key) => <option key={key} value={key}>{moduleNames[key]}</option>)}
                  </select>
                  
                  {currentButtons.length > 0 ? (
                    <select style={{ flex: 1 }} value={selectedButtonIndex} onChange={(e) => setSelectedButtonIndex(parseInt(e.target.value, 10))}>
                      {currentButtons.map((button, index) => <option key={button.id} value={index}>{button.label}</option>)}
                    </select>
                  ) : (
                    <div style={{ flex: 1, color: "var(--color-placeholder)", fontStyle: "italic", display: "flex", alignItems: "center" }}>
                      No buttons in this module
                    </div>
                  )}
                </div>

                {/* Editor Area (Only show if buttons exist) */}
                {currentButtons.length > 0 ? (
                  <div style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: '5px' }}>
                    <div style={{ display: 'flex', alignItems: 'center' }}>
                      <span style={{ fontSize: '0.9em', color: '#888' }}>Type <strong>@</strong> to insert field</span>
                      <div style={{ marginLeft: 'auto', display: 'flex', gap: '5px'}}>
                        <button type="button" className="button-text-small" onClick={insertIfBlock}>+ Huvud/Underärende (If/Else)</button>
                          <button type="button" className="button-text-small" onClick={() => insertLoop("ersattning")}>+ Ersättning Loop</button>
                          <button type="button" className="button-text-small" onClick={() => insertLoop("merkostnader")}>+ Merkostnad Loop</button>
                      </div>
                    </div>
                    
                    <textarea
                      ref={textareaRef}
                      value={currentTemplate}
                      onChange={(e) => handleTemplateChange(e.target.value)}
                      placeholder="Enter template text here... e.g., 'The case number is {ersattning.caseNumber}'"
                      style={{ 
                        flex: 1, 
                        resize: 'none', 
                        fontFamily: 'monospace', 
                        fontSize: '13px', 
                        padding: '10px', 
                        lineHeight: '1.4' 
                      }}
                    />

                    {/* Preview Area */}
<div className="settings-preview" style={{ height: '35%', display: 'flex', flexDirection: 'column' }}>
                      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "5px" }}>
                        <label style={{ fontSize: '0.9em', fontWeight: 'bold', margin: 0 }}>Preview</label>
                        
                        {/* THE NEW TOGGLE SWITCH */}
                        <div style={{ display: "flex", gap: "5px", fontSize: "0.8em" }}>
                           <button 
                             className={`button-text-small ${previewMode === "multi" ? "active" : ""}`}
                             style={{ 
                               backgroundColor: previewMode === "multi" ? "var(--color-primary)" : "transparent",
                               color: previewMode === "multi" ? "white" : "var(--color-text)",
                               border: "1px solid var(--color-primary)",
                               cursor: "pointer"
                             }}
                             onClick={() => setPreviewMode("multi")}
                           >
                             Med Underärenden
                           </button>
                           <button 
                             className={`button-text-small ${previewMode === "single" ? "active" : ""}`}
                             style={{ 
                               backgroundColor: previewMode === "single" ? "var(--color-primary)" : "transparent",
                               color: previewMode === "single" ? "white" : "var(--color-text)",
                               border: "1px solid var(--color-primary)",
                               cursor: "pointer"
                             }}
                             onClick={() => setPreviewMode("single")}
                           >
                             Utan Underärenden
                           </button>
                        </div>
                      </div>
                      
                      <textarea 
                        value={previewText} 
                        readOnly 
                        style={{ 
                          flex: 1, 
                          resize: 'none', 
                          backgroundColor: '#f5f5f5', 
                          color: '#333', 
                          fontSize: '13px',
                          border: '1px solid #ccc' 
                        }} 
                      />
                    </div>
                  </div>
                ) : (
                  <div style={{ display: "flex", alignItems: "center", justifyContent: "center", flex: 1, border: "1px dashed var(--color-border)" }}>
                    <p>Go to "Manage Buttons" to add buttons first.</p>
                  </div>
                )}
              </div>
            )}

            {activeTab === "buttons" && (
              <ManageButtonsTab internalSettings={internalSettings} setInternalSettings={setInternalSettings} />
            )}

            {activeTab === "assistant" && <AssistantSettingsTab />}
          </div>

          <div className="modal-actions">
            <div className="modal-actions-left">
              <button onClick={handleSave} disabled={!hasChanges}>Save</button>
              <button onClick={handleSaveAndClose} disabled={!hasChanges}>Save & Close</button>
            </div>
            <button onClick={handleClose}>Close</button>
          </div>
        </div>
      </div>

      {isFieldPickerOpen && (
        <div
          style={{
            position: "fixed",
            top: popoverPosition.top,
            left: popoverPosition.left,
            zIndex: 10000,
          }}
        >
          <FieldPickerPopover
            fields={allFieldsAsOptions}
            onSelect={handleFieldSelect}
            onClose={() => setFieldPickerOpen(false)}
          />
        </div>
      )}
    </>
  );
}