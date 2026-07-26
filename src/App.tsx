import { useState, useEffect, useMemo, useRef } from "react";
import {
  DndContext,
  closestCenter,
  KeyboardSensor,
  PointerSensor,
  useSensor,
  useSensors,
} from "@dnd-kit/core";
import type { DragEndEvent } from "@dnd-kit/core";
import {
  arrayMove,
  SortableContext,
  sortableKeyboardCoordinates,
  rectSortingStrategy,
} from "@dnd-kit/sortable";
import { onAuthStateChanged, signOut, type User } from "firebase/auth";
import { auth } from "./services/firebase";
import { ErsattningVidForsening } from "./components/ErsattningVidForsening";
import { Merkostnader } from "./components/Merkostnader";
import { Notes } from "./components/Notes";
import { Templates } from "./components/Templates";
import { Ticket } from "./components/Ticket";
import { ChatModule } from "./components/ChatModule"; 
import { SettingsModal } from "./components/SettingsModal";
import { ModuleWrapper } from "./components/ModuleWrapper";
import type {
  FormData,
  ErsattningData,
  MerkostnadData,
  ChatTemplateData,
  UserSettings,
} from "./types";
import {
  onCollectionUpdate,
  getUserSettings,
  createUserSettings,
  updateUserSettings,
} from "./services/firestoreService";
import { replaceTemplateVariables } from "./utils";
import { sortChatTemplates } from "./utils/chatTemplateSort";
import { mirrorChatTemplates } from "./sync/autocompleteBridge";
import "./components/modules.css";
import TrashcanIcon from "./assets/trashcanIcon";
import SettingsIcon from "./assets/settingsIcon";
import MagicWandIcon from "./assets/magicWandIcon";
import MagicWandIconFilled from "./assets/magicWandIconFilled";
import MapIcon from "./assets/mapIcon";
import { Auth } from "./components/Auth";
import { defaultUserSettings } from "./data/defaultUserSettings";
import { Toolbar } from "./components/Toolbar";



// --- Interfaces ---
interface TemplateData {
  id: string;
  label: string;
  content: string;
  labelSE?: string;
  contentSE?: string;
  labelEN?: string;
  contentEN?: string;
  ownerId?: string;
  visibility?: "public" | "private";
}

interface TemplateOption {
  value: string;
  label: string;
}


// --- Helper to get today's date and time in YYYY-MM-DDTHH:MM format ---
const getTodayString = () => {
  const now = new Date();
  now.setMinutes(now.getMinutes() - now.getTimezoneOffset());
  return now.toISOString().slice(0, 16);
};

// --- Initial Data ---
const initialFormData: FormData = {
  ersattning: {
    caseNumber: "",
    decision: "AVSLAG",
    trainNumber: "",
    departureDate: getTodayString(),
    departureStation: "",
    arrivalStation: "",
    delay: "",
    producer: "",
    subCases: [],
  },
  ticket: { bookingNumber: "", cardNumber: "", cost: "" },
  merkostnader: {
    caseNumber: "",
    category: "Mat",
    decision: "Godkänd",
    compensation: "",
    subCases: [],
  },
  templates: { selectedTemplate: "", templateContent: "" },
  notes: {
    bookingNumber: "",
    newBookingNumber: "",
    extraNote: "",
    notesContent: "",
  }
};

function App() {
  const [currentUser, setCurrentUser] = useState<User | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [formData, setFormData] = useState<FormData>(initialFormData);
  const [isSettingsOpen, setSettingsOpen] = useState(false);
  const [userSettings, setUserSettings] = useState<UserSettings>(defaultUserSettings);
  
  const [allTemplates, setAllTemplates] = useState<TemplateData[]>([]);
  // New state for Chat Templates
  const [chatTemplates, setChatTemplates] = useState<ChatTemplateData[]>([]);
  
  const [isExtractionEnabled, setExtractionEnabled] = useState(false);

  const sensors = useSensors(
    useSensor(PointerSensor, {
      activationConstraint: {
        distance: 5,
      },
    }),
    useSensor(KeyboardSensor, {
      coordinateGetter: sortableKeyboardCoordinates,
    })
  );

  const [flashSave, setFlashSave] = useState(false);
  const layoutTimeoutRef = useRef<NodeJS.Timeout | null>(null);

  // Load signals for the autocomplete mirror: it must never write the initial
  // empty array over a good corpus. `isLoading` cannot answer this - it is
  // cleared by the settings fetch (and immediately when signed out), not by the
  // chat-template snapshot.
  const authResolvedRef = useRef(false);
  const chatTemplatesLoadedRef = useRef(false);

  const [editingLayoutId, setEditingLayoutId] = useState<string | null>(null);
  const [editingLayoutName, setEditingLayoutName] = useState<string>("");
  const [isAddModuleModalOpen, setIsAddModuleModalOpen] = useState(false);

  const activeLayoutId = userSettings.activeLayoutId || "1";
  const savedLayouts = userSettings.savedLayouts || defaultUserSettings.savedLayouts;
  const layout = savedLayouts[activeLayoutId] || defaultUserSettings.savedLayouts["1"];

  const ALL_MODULES = ["chat", "templates", "ersattning", "merkostnader", "notes", "ticket"];
  const missingModules = ALL_MODULES.filter(id => !layout.some(m => m.id === id));
  
  const titleMap: Record<string, string> = {
    chat: "Chat Templates",
    templates: "Templates",
    ersattning: "Ersättning vid försening",
    merkostnader: "Merkostnader",
    notes: "Noteringar",
    ticket: "Biljett"
  };

  const handleLayoutChange = (newLayout: any[]) => {
    const newSettings = {
      ...userSettings,
      savedLayouts: {
        ...savedLayouts,
        [activeLayoutId]: newLayout,
      }
    };
    setUserSettings(newSettings); 

    if (layoutTimeoutRef.current) clearTimeout(layoutTimeoutRef.current);
    layoutTimeoutRef.current = setTimeout(() => {
      if (currentUser) {
        // Auto-save without triggering another local state update to prevent bouncing
        import("./services/firestoreService").then(({ updateUserSettings }) => {
            updateUserSettings(currentUser.uid, newSettings);
        });
      }
      setFlashSave(true);
      setTimeout(() => setFlashSave(false), 500);
    }, 3000);
  };

  const handleRemoveModule = (moduleId: string) => {
    const newLayout = layout.filter((m) => m.id !== moduleId);
    handleLayoutChange(newLayout);
  };

  const handleSaveLayoutName = (id: string) => {
    if (editingLayoutName.trim() === "") {
        setEditingLayoutId(null);
        return;
    }
    const newSettings = {
      ...userSettings,
      layoutNames: {
        ...(userSettings.layoutNames || {}),
        [id]: editingLayoutName.trim()
      }
    };
    setUserSettings(newSettings);
    if (currentUser) {
      import("./services/firestoreService").then(({ updateUserSettings }) => {
        updateUserSettings(currentUser.uid, newSettings);
      });
    }
    setEditingLayoutId(null);
  };

  const handleAddModule = (moduleId: string) => {
    const newLayout = [...layout, { id: moduleId, isCollapsed: false }];
    handleLayoutChange(newLayout);
    setIsAddModuleModalOpen(false);
  };

  const handleDragEnd = (event: DragEndEvent) => {
    const { active, over } = event;
    if (active.id !== over?.id) {
      const oldIndex = layout.findIndex((item) => item.id === active.id);
      const newIndex = layout.findIndex((item) => item.id === over?.id);
      const newLayout = arrayMove(layout, oldIndex, newIndex);
      handleLayoutChange(newLayout);
    }
  };

  const handleToggleCollapse = (id: string, collapsed: boolean) => {
    const newLayout = layout.map(item => item.id === id ? { ...item, isCollapsed: collapsed } : item);
    handleLayoutChange(newLayout);
  };

  const handleResizeEnd = (id: string, width: string, height: string) => {
    const newLayout = layout.map(item => item.id === id ? { ...item, width, height } : item);
    handleLayoutChange(newLayout);
  };

  const switchLayout = (id: string) => {
    const newSettings = { ...userSettings, activeLayoutId: id };
    setUserSettings(newSettings);
    if (currentUser) {
      import("./services/firestoreService").then(({ updateUserSettings }) => {
          updateUserSettings(currentUser.uid, newSettings);
      });
    }
  };

  const handleChatOrderChange = (order: string[]) => {
    const newSettings = { ...userSettings, chatTemplateOrder: order };
    setUserSettings(newSettings);
    if (currentUser) {
      updateUserSettings(currentUser.uid, newSettings);
    }
  };

  // Effect to listen for auth state changes
  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (user) => {
      authResolvedRef.current = true;
      setCurrentUser(user);
    });
    return () => unsubscribe();
  }, []);

  // Effect to load all user data
  useEffect(() => {
    if (!currentUser) {
      chatTemplatesLoadedRef.current = false;
      setAllTemplates([]);
      setChatTemplates([]);
      setUserSettings(defaultUserSettings);
      setIsLoading(false);
      return;
    }

    // 1. Fetch Standard Templates
    const unsubscribeTemplates = onCollectionUpdate(
      "templates",
      currentUser.uid,
      (fetchedTemplates) => {
        const templates = fetchedTemplates.map((t) => ({
          id: t.id,
          label: t.label || "Untitled",
          content: t.content || "",
          labelSE: t.labelSE || t.label || "",
          contentSE: t.contentSE || t.content || "",
          labelEN: t.labelEN || "",
          contentEN: t.contentEN || "",
          ownerId: t.ownerId,
          visibility: t.visibility
        }));
        setAllTemplates(templates);
      }
    );

    // 2. Fetch Chat Templates
    const unsubscribeChatTemplates = onCollectionUpdate(
      "chatTemplates",
      currentUser.uid,
      (fetchedDocs) => {
        const chats = fetchedDocs as ChatTemplateData[];
        chatTemplatesLoadedRef.current = true;
        setChatTemplates(chats);
      }
    );

    // 3. Load User Settings
    const loadUserSettings = async () => {
      const settings = (await getUserSettings(
        currentUser.uid
      )) as UserSettings | null;
      if (settings) {
        setUserSettings(settings);
      } else {
        await createUserSettings(currentUser.uid, defaultUserSettings);
        setUserSettings(defaultUserSettings);
      }
      setIsLoading(false);
    };

    loadUserSettings();

    return () => {
      unsubscribeTemplates();
      unsubscribeChatTemplates();
    };
  }, [currentUser]);

  // Extraction Listener
  useEffect(() => {
    const messageListener = (message: any) => {
      if (message.type !== "EXTRACTED_VALUES") return;

      const scrapedData = message.payload;
      console.log("Received data:", scrapedData);

      setFormData((prevData) => {
        const newData = JSON.parse(JSON.stringify(prevData));
        const { caseType, mainCaseNumber, caseNumber, ...restOfData } = scrapedData;

        const getSignature = (caseData: any) =>
          [
            caseData.trainNumber,
            caseData.departureDate,
            caseData.departureStation,
            caseData.arrivalStation,
          ].join("|");

        // --- SUB-CASE LOGIC ---
        if (mainCaseNumber && caseNumber) {
          const isMerkostnadSubCase = caseType === "Kundserviceärende";

          if (isMerkostnadSubCase) {
            newData.merkostnader.caseNumber = mainCaseNumber;
            let subCase = newData.merkostnader.subCases.find(
              (sc: MerkostnadData) => sc.caseNumber === caseNumber
            );

            if (subCase) {
              Object.assign(subCase, restOfData);
              if (scrapedData.underkategori)
                subCase.category = scrapedData.underkategori;
              if (scrapedData.compensation)
                subCase.compensation = scrapedData.compensation;
            } else {
              newData.merkostnader.subCases.push({
                id: `subcase-merk-${Date.now()}`,
                caseNumber: caseNumber,
                category: scrapedData.underkategori || "Mat",
                decision: "Godkänd",
                compensation: scrapedData.compensation || "",
              });
            }
            if (scrapedData.relatedErsattningCase) {
              newData.ersattning.caseNumber = scrapedData.relatedErsattningCase;
            }
          } else {
            // Ersättning sub-case
            const ersattning = newData.ersattning;
            ersattning.caseNumber = mainCaseNumber;

            let subCaseToUpdate = ersattning.subCases.find(
              (sc: ErsattningData) => sc.caseNumbers?.includes(caseNumber)
            );

            if (subCaseToUpdate) {
              Object.assign(subCaseToUpdate, restOfData);
            } else {
              const newSubCase: ErsattningData = {
                id: `subcase-${Date.now()}`,
                caseNumbers: [caseNumber],
                ...initialFormData.ersattning,
                ...restOfData,
              };
              ersattning.subCases.push(newSubCase);
              subCaseToUpdate = newSubCase;
            }

            if (subCaseToUpdate) {
              const currentSignature = getSignature(subCaseToUpdate);
              if (currentSignature !== "|||") {
                const mergeTarget = ersattning.subCases.find(
                  (sc: ErsattningData) =>
                    sc.id !== subCaseToUpdate.id &&
                    getSignature(sc) === currentSignature
                );

                if (mergeTarget) {
                  mergeTarget.caseNumbers = [
                    ...new Set([
                      ...mergeTarget.caseNumbers!,
                      ...subCaseToUpdate.caseNumbers!,
                    ]),
                  ];
                  ersattning.subCases = ersattning.subCases.filter(
                    (sc: ErsattningData) => sc.id !== subCaseToUpdate.id
                  );
                }
              }
            }
          }
        }
        // --- MAIN CASE & STANDARD CASE LOGIC ---
        else if (caseNumber) {
          const mapping = {
            departureStation: { section: "ersattning", field: "departureStation" },
            arrivalStation: { section: "ersattning", field: "arrivalStation" },
            trainNumber: { section: "ersattning", field: "trainNumber" },
            delay: { section: "ersattning", field: "delay" },
            departureDate: { section: "ersattning", field: "departureDate" },
            bookingNumber: { section: "ticket", field: "bookingNumber" },
            cost: { section: "ticket", field: "cost" },
            cardNumber: { section: "ticket", field: "cardNumber" },
            compensation: { section: "merkostnader", field: "compensation" },
          };

          Object.entries(scrapedData).forEach(([key, value]) => {
            if (value && (mapping as any)[key]) {
              const { section, field } = (mapping as any)[key];
              if ((newData as any)[section]) {
                (newData as any)[section][field] = value;
              }
            }
          });

          if (caseType === "Huvudärende - Merkostnad") {
            newData.merkostnader.caseNumber = caseNumber;
            if (scrapedData.relatedErsattningCase) {
              newData.ersattning.caseNumber = scrapedData.relatedErsattningCase;
            }
          } else if (caseType === "Kundserviceärende") {
            newData.merkostnader.caseNumber = caseNumber;
            newData.ersattning.caseNumber =
              scrapedData.relatedErsattningCase ||
              newData.ersattning.caseNumber;
            if (scrapedData.underkategori) {
              newData.merkostnader.category = scrapedData.underkategori;
            }
          } else {
            newData.ersattning.caseNumber = caseNumber;
          }
        }
        return newData;
      });
    };

    chrome.runtime.onMessage.addListener(messageListener);
    return () => chrome.runtime.onMessage.removeListener(messageListener);
  }, []);

  // Mirror the chat templates to chrome.storage (in panel display order) so the
  // CXone autocomplete content script can read them. Signed in, wait for the
  // first snapshot: mirroring the pre-load empty array would wipe a working
  // corpus whenever Firestore is slow or unreachable.
  //
  // Signing out mid-session does mirror the empty list: clearing the templates
  // changes `chatTemplates`, which re-runs this. Starting up already signed out
  // generally does not. Auth resolving flips a ref and hands setCurrentUser the
  // null it already holds, so it causes no render of its own, and the mount
  // render that does happen usually lands before it - with the ref still false.
  // The previous session's corpus therefore tends to survive a signed-out cold
  // start until the next sign-in. Stale, but readable, which is the better
  // failure of the two: the alternative wipes the agent's templates every time
  // the panel opens before auth has answered.
  useEffect(() => {
    const ready = currentUser
      ? chatTemplatesLoadedRef.current
      : authResolvedRef.current;
    if (!ready) return;
    mirrorChatTemplates(
      sortChatTemplates(chatTemplates, userSettings.chatTemplateOrder || [])
    );
  }, [currentUser, chatTemplates, userSettings.chatTemplateOrder]);

  const templateOptions: TemplateOption[] = useMemo(() => {
    return allTemplates.map((template) => ({
      value: template.id,
      label: template.label,
    }));
  }, [allTemplates]);

  const handleMerkostnadSubCaseChange = (
    subCaseId: string,
    field: string,
    value: string
  ) => {
    setFormData((prevData) => {
      const newSubCases = prevData.merkostnader.subCases.map((sc) =>
        sc.id === subCaseId ? { ...sc, [field]: value } : sc
      );
      return {
        ...prevData,
        merkostnader: { ...prevData.merkostnader, subCases: newSubCases },
      };
    });
  };

  const handleDeleteMerkostnadSubCase = (subCaseId: string) => {
    setFormData((prevData) => {
      const newSubCases = prevData.merkostnader.subCases.filter(
        (sc) => sc.id !== subCaseId
      );
      return {
        ...prevData,
        merkostnader: { ...prevData.merkostnader, subCases: newSubCases },
      };
    });
  };

  const handleDataChange = (
    section: keyof FormData,
    field: string,
    value: string
  ) => {
    setFormData((prevData) => ({
      ...prevData,
      [section]: { ...prevData[section], [field]: value },
    }));
  };

  const handleSubCaseDataChange = (
    subCaseId: string,
    field: string,
    value: string
  ) => {
    setFormData((prevData) => {
      const newSubCases = prevData.ersattning.subCases.map((sc) =>
        sc.id === subCaseId ? { ...sc, [field]: value } : sc
      );
      return {
        ...prevData,
        ersattning: { ...prevData.ersattning, subCases: newSubCases },
      };
    });
  };

  const handleDeleteSubCase = (subCaseId: string) => {
    setFormData((prevData) => {
      const newSubCases = prevData.ersattning.subCases.filter(
        (sc) => sc.id !== subCaseId
      );
      return {
        ...prevData,
        ersattning: { ...prevData.ersattning, subCases: newSubCases },
      };
    });
  };

  const handleClear = (section?: keyof FormData) => {
    if (section) {
      setFormData((prevData) => ({
        ...prevData,
        [section]: initialFormData[section],
      }));
    } else {
      setFormData(initialFormData);
    }
  };

  const toggleExtraction = () => {
    const newState = !isExtractionEnabled;
    setExtractionEnabled(newState);
    chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
      if (tabs[0]?.id) {
        chrome.tabs.sendMessage(
          tabs[0].id,
          { type: "TOGGLE_EXTRACTION", payload: newState },
          () => {
            if (chrome.runtime.lastError) {
              console.warn(
                "SJ Wizard: Could not connect to the content script. Try refreshing the Siebel page."
              );
            }
          }
        );
      }
    });
  };

  const handleTemplateSelect = (templateId: string) => {
    const selected = allTemplates.find((t) => t.id === templateId);
    if (selected) {
      const content = selected.contentSE || selected.content;
      const processedContent = replaceTemplateVariables(content, formData);
      navigator.clipboard.writeText(processedContent);
      setFormData((prev) => ({
        ...prev,
        templates: {
          selectedTemplate: templateId,
          templateContent: content,
        },
      }));
    }
  };

  const handleLogout = () => {
    signOut(auth).catch((error) => console.error("Logout Error:", error));
  };

  const handleSettingsSave = async (newSettings: UserSettings) => {
    if (!currentUser) return;
    setUserSettings(newSettings);
    await updateUserSettings(currentUser.uid, newSettings);
  };

  if (isLoading) {
    return <div className="app-container">Loading...</div>;
  }

  if (!currentUser) {
    return <Auth />;
  }

  return (
    <div className="app-container">
      <Toolbar>
        <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
          <button
            className="button-svg"
            title="Settings"
            onClick={() => setSettingsOpen(true)}
          >
            <SettingsIcon />
          </button>
          
          {/* Layout Badges */}
          <div style={{ display: "flex", gap: "8px", padding: "0 8px", borderLeft: "1px solid var(--color-border)", borderRight: "1px solid var(--color-border)" }}>
            {["1", "2", "3"].map((id) => {
              const displayName = userSettings.layoutNames?.[id] || id;
              const isEditing = editingLayoutId === id;

              return (
                <div key={id} style={{ position: "relative" }}>
                  {isEditing ? (
                    <input
                      autoFocus
                      className="input"
                      style={{ width: "80px", height: "24px", fontSize: "12px", padding: "0 4px", borderRadius: "12px" }}
                      value={editingLayoutName}
                      onChange={(e) => setEditingLayoutName(e.target.value)}
                      onBlur={() => handleSaveLayoutName(id)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') handleSaveLayoutName(id);
                        if (e.key === 'Escape') setEditingLayoutId(null);
                      }}
                    />
                  ) : (
                    <button
                      onClick={() => switchLayout(id)}
                      style={{
                        minWidth: "24px",
                        padding: "0 8px",
                        height: "24px",
                        borderRadius: "12px",
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "center",
                        border: "none",
                        cursor: "pointer",
                        fontWeight: "bold",
                        fontSize: "12px",
                        color: activeLayoutId === id ? "#fff" : "var(--color-placeholder)",
                        backgroundColor: activeLayoutId === id 
                          ? (flashSave ? "var(--color-success-light, #4caf50)" : "var(--color-primary)")
                          : "var(--color-surface)",
                        transition: "background-color 0.3s ease",
                      }}
                      title={`Layout ${displayName}`}
                    >
                      {displayName}
                    </button>
                  )}
                  
                  {!isEditing && (
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        setEditingLayoutId(id);
                        setEditingLayoutName(displayName);
                      }}
                      style={{
                        position: "absolute",
                        top: "-4px",
                        right: "-4px",
                        width: "14px",
                        height: "14px",
                        borderRadius: "7px",
                        backgroundColor: "var(--color-containerbg2)",
                        border: "1px solid var(--color-border)",
                        color: "var(--color-primary)",
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "center",
                        fontSize: "8px",
                        cursor: "pointer",
                        zIndex: 10,
                        padding: 0
                      }}
                      title="Edit Name"
                    >
                      &#x270E;
                    </button>
                  )}
                </div>
              );
            })}
          </div>

          <button
            className={`button-svg ${isExtractionEnabled ? "active" : ""}`}
            title="Toggle Siebel Data Extraction"
            onClick={toggleExtraction}
          >
            {isExtractionEnabled ? <MagicWandIconFilled /> : <MagicWandIcon />}
          </button>
          <button
            className="button-svg"
            title="Tågkarta"
            onClick={() =>
              chrome.windows.create({
                url: chrome.runtime.getURL("tågkarta.pdf"),
                type: "popup",
                width: 1350,
                height: 1000,
                left: 0,
                top: 500,
              })
            }
          >
            <MapIcon />
          </button>
          <button
            className="button-svg"
            title="Clear all fields"
            onClick={() => handleClear()}
          >
            <TrashcanIcon />
          </button>
        </div>
      </Toolbar>

      <DndContext
        sensors={sensors}
        collisionDetection={closestCenter}
        onDragEnd={handleDragEnd}
      >
        <div style={{ display: "flex", flexWrap: "wrap", gap: "5px", justifyContent: "space-between" }}>
          <SortableContext
            items={layout.map((item) => item.id)}
            strategy={rectSortingStrategy}
          >
            {layout.map((item) => {
              let content = null;
              switch (item.id) {
                case "ersattning":
                  content = (
                    <ErsattningVidForsening
                      data={formData}
                      onChange={(field, value) =>
                        handleDataChange("ersattning", field, value)
                      }
                      onSubCaseChange={handleSubCaseDataChange}
                      onDeleteSubCase={handleDeleteSubCase}
                      onClear={() => handleClear("ersattning")}
                      customButtons={userSettings.copyConfig.ersattning || []}
                      subCaseButtons={userSettings.copyConfig.ersattning_sub || []}
                    />
                  );
                  break;
                case "merkostnader":
                  content = (
                    <Merkostnader
                      data={formData}
                      onChange={(field, value) =>
                        handleDataChange("merkostnader", field, value)
                      }
                      onClear={() => handleClear("merkostnader")}
                      customButtons={userSettings.copyConfig.merkostnader || []}
                      subCaseButtons={userSettings.copyConfig.merkostnader_sub || []}
                      onSubCaseChange={handleMerkostnadSubCaseChange}
                      onDeleteSubCase={handleDeleteMerkostnadSubCase}
                    />
                  );
                  break;
                case "chat":
                  content = (
                    <ChatModule
                      chatTemplates={chatTemplates}
                      userId={currentUser.uid}
                      customButtons={userSettings.copyConfig.chat || []}
                      formData={formData}
                      templateOrder={userSettings.chatTemplateOrder || []}
                      onOrderChange={handleChatOrderChange}
                    />
                  );
                  break;
                case "ticket":
                  content = (
                    <Ticket
                      data={formData}
                      onChange={(field, value) => handleDataChange("ticket", field, value)}
                      onClear={() => handleClear("ticket")}
                      customButtons={userSettings.copyConfig.ticket || []}
                    />
                  );
                  break;
                case "templates":
                  content = (
                    <Templates
                      onSelectTemplate={handleTemplateSelect}
                      allTemplates={allTemplates}
                      templateOptions={templateOptions}
                      userId={currentUser.uid}
                      data={formData}
                      customButtons={userSettings.copyConfig.templates || []}
                    />
                  );
                  break;
                case "notes":
                  content = (
                    <div className="notes-container">
                      <Notes
                        data={formData}
                        onChange={(field, value) => handleDataChange("notes", field, value)}
                        onClear={() => handleClear("notes")}
                        customButtons={userSettings.copyConfig.notes || []}
                      />
                    </div>
                  );
                  break;
                default:
                  return null;
              }

              return (
                <ModuleWrapper
                  key={item.id}
                  id={item.id}
                  title={titleMap[item.id] || item.id}
                  isCollapsed={item.isCollapsed}
                  onToggleCollapse={handleToggleCollapse}
                  width={item.width}
                  height={item.height}
                  onResizeEnd={handleResizeEnd}
                  onRemove={handleRemoveModule}
                >
                  {content}
                </ModuleWrapper>
              );
            })}
          </SortableContext>
        </div>
      </DndContext>

      {missingModules.length > 0 && (
        <button
          onClick={() => setIsAddModuleModalOpen(true)}
          style={{
            width: "calc(100% - 20px)",
            margin: "0 10px 10px 10px",
            padding: "12px",
            borderRadius: "var(--border-radius)",
            backgroundColor: "rgba(255, 255, 255, 0.05)",
            backdropFilter: "blur(10px)",
            border: "1px dashed var(--color-border)",
            color: "var(--color-primary)",
            fontWeight: "bold",
            fontSize: "14px",
            cursor: "pointer",
            transition: "background-color 0.2s"
          }}
          onMouseEnter={(e) => e.currentTarget.style.backgroundColor = "rgba(255, 255, 255, 0.1)"}
          onMouseLeave={(e) => e.currentTarget.style.backgroundColor = "rgba(255, 255, 255, 0.05)"}
        >
          Add Modules +
        </button>
      )}

      {isAddModuleModalOpen && (
        <div className="modal-overlay" onClick={() => setIsAddModuleModalOpen(false)}>
          <div className="modal-content" onClick={(e) => e.stopPropagation()} style={{ maxWidth: "400px" }}>
            <h2>Add Modules</h2>
            <div style={{ display: "flex", flexDirection: "column", gap: "10px", marginTop: "20px" }}>
              {missingModules.map(id => (
                <button
                  key={id}
                  className="button"
                  onClick={() => handleAddModule(id)}
                  style={{ justifyContent: "flex-start", padding: "10px" }}
                >
                  + {titleMap[id] || id}
                </button>
              ))}
              {missingModules.length === 0 && (
                <p style={{ color: "var(--color-placeholder)" }}>All modules are already added to this layout.</p>
              )}
            </div>
            <div className="modal-buttons" style={{ marginTop: "20px", justifyContent: "flex-end" }}>
              <button className="button-secondary" onClick={() => setIsAddModuleModalOpen(false)}>
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      <SettingsModal
        isOpen={isSettingsOpen}
        onClose={() => setSettingsOpen(false)}
        userSettings={userSettings}
        onSave={handleSettingsSave}
        currentUser={currentUser}
        onLogout={handleLogout}
      />
    </div>
  );
}

export default App;