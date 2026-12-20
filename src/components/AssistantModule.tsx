// The Assistant module: the user's sj-rag server in the panel, as a RAG tab
// for looking things up and an Assist tab for wording replies.
//
// Everything worth keeping lives in the store, not here. ModuleWrapper
// unmounts its children on collapse and on fullscreen, so this component only
// renders what the store holds and passes clicks on; an answer that lands
// while the module is collapsed is there when it comes back.
import { useEffect, useState } from "react";
import type { AssistConfig, AssistStore, ServerStatus } from "../assist/types";
import { assistStore, useAssistStore } from "../assist/store";
import {
  getAssistConfig,
  requestHostPermission,
  subscribeAssistConfig,
} from "../sync/assistConfig";
import { RagTab } from "./RagTab";
import { AssistTab } from "./AssistTab";

interface AssistantModuleProps {
  /** Tests hand in a fake; the panel uses the one module-scope store. */
  store?: AssistStore;
}

/** What the status dot says on hover. */
function statusTitle(status: ServerStatus, detail?: string): string {
  switch (status) {
    case "up":
      return "sj-rag is up. Click to check again.";
    case "unknown":
      return "Checking sj-rag…";
    case "down":
      return `sj-rag is down${detail ? `: ${detail}` : "."} Click to retry.`;
    case "outdated":
      return "sj-rag is running old code. Restart it, then click to check again.";
    case "unconfigured":
      return "Not set up yet. Settings → Assistant.";
    case "no-permission":
      return "Chrome has not granted access to sj-rag. Click to check again.";
  }
}

/**
 * The saved server address, followed rather than read once: the Grant access
 * button needs it the moment it is clicked, with nothing to wait for.
 */
function useConfig(): AssistConfig | null {
  const [config, setConfig] = useState<AssistConfig | null>(null);

  useEffect(() => {
    let live = true;
    // A change heard before the first read comes back is newer than that read.
    let heard = false;
    getAssistConfig().then((stored) => {
      if (live && !heard) setConfig(stored);
    });
    const unsubscribe = subscribeAssistConfig((next) => {
      heard = true;
      if (live) setConfig(next);
    });
    return () => {
      live = false;
      unsubscribe();
    };
  }, []);

  return config;
}

export function AssistantModule({ store = assistStore }: AssistantModuleProps) {
  const state = useAssistStore(store);
  const config = useConfig();
  const { status, detail } = state.server;

  // Chrome only shows the prompt inside the click's own gesture, so the
  // request is the first thing the handler reaches - no await before it.
  const grant = () => {
    if (!config) return;
    requestHostPermission(config.baseUrl).then((ok) => {
      if (ok) void store.checkServer();
    });
  };

  const retry = () => void store.checkServer();

  let body;
  if (status === "unconfigured") {
    body = (
      <div className="assistant-card">
        <strong>Connect your sj-rag server</strong>
        <p>Add its address and API key in Settings → Assistant.</p>
      </div>
    );
  } else if (status === "no-permission") {
    body = (
      <div className="assistant-card">
        <strong>Chrome needs access to sj-rag</strong>
        <p>The server is set up, but Chrome has not been allowed to reach it yet.</p>
        <button className="assistant-primary" onClick={grant} disabled={!config}>
          Grant access
        </button>
      </div>
    );
  } else if (status === "outdated") {
    body = (
      <div className="assistant-card">
        <strong>Restart sj-rag to update it</strong>
        <p>The server is running code from before the assistant. Restart it, then check again.</p>
        {detail && <p className="assistant-muted">{detail}</p>}
        <button onClick={retry}>Check again</button>
      </div>
    );
  } else {
    body = (
      <>
        {status === "down" && (
          <div className="assistant-banner assistant-banner-error" role="alert">
            <span>sj-rag is unreachable{detail ? `: ${detail}` : "."}</span>
            <button className="assistant-link-button" onClick={retry}>
              Retry
            </button>
          </div>
        )}
        {state.tab === "rag" ? (
          <RagTab store={store} state={state} />
        ) : (
          <AssistTab store={store} state={state} />
        )}
      </>
    );
  }

  return (
    <div className="section-container assistant-module">
      <div className="section-header assistant-header">
        <div className="modal-tabs assistant-tabs" role="tablist">
          <button
            role="tab"
            aria-selected={state.tab === "rag"}
            className={`tab-button ${state.tab === "rag" ? "active" : ""}`}
            onClick={() => store.setTab("rag")}
          >
            RAG
          </button>
          <button
            role="tab"
            aria-selected={state.tab === "assist"}
            className={`tab-button ${state.tab === "assist" ? "active" : ""}`}
            onClick={() => store.setTab("assist")}
          >
            Assist
          </button>
        </div>
        <button
          className={`assistant-status-dot assistant-status-${status}`}
          title={statusTitle(status, detail)}
          aria-label={statusTitle(status, detail)}
          onClick={retry}
        />
      </div>
      {state.persistError && (
        <div className="assistant-banner assistant-banner-warn" role="alert">
          {state.persistError}
        </div>
      )}
      <div className="assistant-body">{body}</div>
    </div>
  );
}
