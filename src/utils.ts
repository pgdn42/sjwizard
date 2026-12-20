import type { FormData } from "./types";

const getNestedValue = (obj: any, path: string): string => {
  if (!obj) return "";
  return path.split(".").reduce((acc, part) => (acc && acc[part] ? acc[part] : ""), obj) || "";
};

export function replaceTemplateVariables(
  templateString: string,
  formData: FormData
): string {
  return buildStringFromTemplate(templateString, formData);
}

export function buildStringFromTemplate(
  template: string,
  formData: FormData,
  contextData: any = null,
  contextType?: "ersattning" | "merkostnader"
): string {
  if (!template || typeof template !== "string") return "";

  let result = template;

  // 1. HANDLE CONDITIONAL BLOCKS (IF/ELSE)
  const hasErsattningSubCases = formData.ersattning?.subCases?.length > 0;
  const hasMerkostnaderSubCases = formData.merkostnader?.subCases?.length > 0;

  // Legacy fallback
  const hasSubCases = hasErsattningSubCases || hasMerkostnaderSubCases;
  const ifRegex = /{{#if_has_subcases}}([\s\S]*?)(?:{{else}}([\s\S]*?))?{{\/if}}/g;
  result = result.replace(ifRegex, (_: string, rawIf: string, rawElse: string | undefined) => {
    return hasSubCases ? (rawIf ? rawIf.replace(/^\n+|\n+$/g, "") : "") : (rawElse ? rawElse.replace(/^\n+|\n+$/g, "") : "");
  });

  const ifErsRegex = /{{#if_has_ersattning_subcases}}([\s\S]*?)(?:{{else}}([\s\S]*?))?{{\/if}}/g;
  result = result.replace(ifErsRegex, (_: string, rawIf: string, rawElse: string | undefined) => {
    return hasErsattningSubCases ? (rawIf ? rawIf.replace(/^\n+|\n+$/g, "") : "") : (rawElse ? rawElse.replace(/^\n+|\n+$/g, "") : "");
  });

  const ifMerkRegex = /{{#if_has_merkostnader_subcases}}([\s\S]*?)(?:{{else}}([\s\S]*?))?{{\/if}}/g;
  result = result.replace(ifMerkRegex, (_: string, rawIf: string, rawElse: string | undefined) => {
    return hasMerkostnaderSubCases ? (rawIf ? rawIf.replace(/^\n+|\n+$/g, "") : "") : (rawElse ? rawElse.replace(/^\n+|\n+$/g, "") : "");
  });

  // 2. HANDLE LOOPS
  const loopPatterns = [
    { tag: "ersattning", source: formData.ersattning.subCases },
    { tag: "merkostnader", source: formData.merkostnader.subCases },
  ];

  loopPatterns.forEach(({ tag, source }) => {
    const regex = new RegExp(`{{#loop_${tag}}}([\\s\\S]*?){{\\/loop}}`, "g");
    
    result = result.replace(regex, (_: string, rawInnerContent: string) => {
      if (!source || !Array.isArray(source) || source.length === 0) return "";
      const innerContent = rawInnerContent.replace(/^\n+|\n+$/g, "");

      return source.map((item) => {
        return innerContent.replace(/{([a-zA-Z0-9_.]+)}/g, (__: string, key: string) => {
          if (tag === "ersattning") {
            if (key === "underarende.ersattning.departureDateWithTime" || key === "departureDateWithTime" || key === "subcase.departureDateWithTime") {
              const dateValue = (item as any).departureDate;
              return dateValue ? String(dateValue).replace("T", " ") : "";
            }
            if (key === "underarende.ersattning.departureDate" || key === "departureDate" || key === "subcase.departureDate") {
              const dateValue = (item as any).departureDate;
              return dateValue ? String(dateValue).split("T")[0] : "";
            }
          }
          
          const loopPrefixLegacy = `underarende.${tag}.`;
          const loopPrefixNew = `subcase.`;
          
          if (key.startsWith(loopPrefixLegacy)) {
             const itemKey = key.replace(loopPrefixLegacy, "");
             if (item && itemKey in item) return String(item[itemKey as keyof typeof item] || "");
          }
          if (key.startsWith(loopPrefixNew)) {
             const itemKey = key.replace(loopPrefixNew, "");
             if (item && itemKey in item) return String(item[itemKey as keyof typeof item] || "");
          }

          if (item && key in item) return String(item[key as keyof typeof item] || "");
          return getNestedValue(formData, key);
        });
      }).join("\n");
    });
  });

  // 3. HANDLE VARIABLES (Context Aware)
  result = result.replace(/{([a-zA-Z0-9_.]+)}/g, (_: string, key: string) => {
    // Date virtual fields
    if (key.endsWith(".departureDateWithTime") || key === "departureDateWithTime") {
      let dateValue = contextData?.departureDate;
      if (!dateValue && key.startsWith("underarende.ersattning.")) {
        dateValue = formData.ersattning?.subCases?.[0]?.departureDate;
      }
      if (!dateValue) dateValue = getNestedValue(formData, "ersattning.departureDate");
      return dateValue ? String(dateValue).replace("T", " ") : "";
    }
    
    if (key.endsWith(".departureDate") || key === "departureDate") {
      let dateValue = contextData?.departureDate;
      if (!dateValue && key.startsWith("underarende.ersattning.")) {
        dateValue = formData.ersattning?.subCases?.[0]?.departureDate;
      }
      if (!dateValue) dateValue = getNestedValue(formData, "ersattning.departureDate");
      return dateValue ? String(dateValue).split("T")[0] : "";
    }
    
    // Context mapping
    if (contextData && contextType) {
      if (key.startsWith("subcase.")) {
        const fieldName = key.replace("subcase.", "");
        if (fieldName in contextData) return String(contextData[fieldName] || "");
      } else if (key.startsWith(`underarende.${contextType}.`)) {
        const fieldName = key.replace(`underarende.${contextType}.`, "");
        if (fieldName in contextData) return String(contextData[fieldName] || "");
      } else if (key in contextData) {
        return String(contextData[key] || "");
      }
    }

    // Fallback if no contextData provided (e.g. main form button reading a subcase field)
    if (key.startsWith("underarende.ersattning.") || (key.startsWith("subcase.") && contextType === "ersattning")) {
      const fieldName = key.replace(/^(underarende\.ersattning\.|subcase\.)/, "");
      const firstSubCase = formData.ersattning?.subCases?.[0];
      if (firstSubCase && fieldName in firstSubCase) return String((firstSubCase as any)[fieldName] || "");
    } else if (key.startsWith("underarende.merkostnader.") || (key.startsWith("subcase.") && contextType === "merkostnader")) {
      const fieldName = key.replace(/^(underarende\.merkostnader\.|subcase\.)/, "");
      const firstSubCase = formData.merkostnader?.subCases?.[0];
      if (firstSubCase && fieldName in firstSubCase) return String((firstSubCase as any)[fieldName] || "");
    }

    return getNestedValue(formData, key);
  });

  return result;
}

/**
 * Calculates coordinates for the Field Picker Popover.
 */
export function getCaretCoordinates(
  element: HTMLTextAreaElement,
  position: number
) {
  const properties = [
    "direction", "boxSizing", "width", "height", "overflowX", "overflowY",
    "borderTopWidth", "borderRightWidth", "borderBottomWidth", "borderLeftWidth",
    "paddingTop", "paddingRight", "paddingBottom", "paddingLeft",
    "fontStyle", "fontVariant", "fontWeight", "fontStretch", "fontSize",
    "fontSizeAdjust", "lineHeight", "fontFamily", "textAlign", "textTransform",
    "textIndent", "textDecoration", "letterSpacing", "wordSpacing", "tabSize", "MozTabSize",
  ];

  const isFirefox = "mozInnerScreenX" in window;

  const div = document.createElement("div");
  div.id = "input-textarea-caret-position-mirror-div";
  document.body.appendChild(div);

  const style = div.style;
  const computed = window.getComputedStyle(element);

  style.whiteSpace = "pre-wrap";
  style.wordWrap = "break-word";
  style.position = "absolute";
  style.visibility = "hidden";

  properties.forEach(function (prop) {
    // @ts-ignore
    style[prop] = computed[prop];
  });

  if (isFirefox) {
    if (element.scrollHeight > parseInt(computed.height))
      style.overflowY = "scroll";
  } else {
    style.overflow = "hidden";
  }

  div.textContent = element.value.substring(0, position);

  const span = document.createElement("span");
  span.textContent = element.value.substring(position) || ".";
  div.appendChild(span);

  const coordinates = {
    top: span.offsetTop + parseInt(computed.borderTopWidth),
    left: span.offsetLeft + parseInt(computed.borderLeftWidth),
    height: parseInt(computed.lineHeight),
  };

  document.body.removeChild(div);
  
  const rect = element.getBoundingClientRect();
  return {
    top: rect.top + coordinates.top - element.scrollTop,
    left: rect.left + coordinates.left,
    height: coordinates.height,
  };
}