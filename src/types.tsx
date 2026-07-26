export interface ErsattningData {
  id?: string;
  caseNumber?: string; // Now optional for sub-cases
  caseNumbers?: string[]; // New: for sub-cases
  decision: string;
  trainNumber: string;
  departureDate: string;
  departureStation: string;
  arrivalStation: string;
  delay: string;
  producer: string;
}

export interface MerkostnadData {
  id?: string;
  caseNumber: string;
  category: string;
  decision: string;
  compensation: string;
}

export interface FormData {
  ersattning: ErsattningData & {
    // Use the base type
    subCases: ErsattningData[]; // Add an array for sub-cases
  };
  ticket: { bookingNumber: string; cardNumber: string; cost: string };
  merkostnader: MerkostnadData & {
    subCases: MerkostnadData[];
  };
  templates: { selectedTemplate: string; templateContent: string };
  notes: {
    bookingNumber: string;
    newBookingNumber: string;
    extraNote: string;
    notesContent: string;
  };
}

export interface ModuleLayout {
  id: string;
  isCollapsed?: boolean;
  width?: string | number;
  height?: string | number;
}

export interface UserSettings {
  copyConfig: CopyConfig;
  savedLayouts: Record<string, ModuleLayout[]>;
  layoutNames?: Record<string, string>; // User-defined names for layouts
  activeLayoutId: string;
  chatTemplateOrder?: string[]; // Per-user ordering of chat templates (template ids)
}

export interface CustomButton {
  id: string;
  label: string;
  icon: string;
  type: "copy" | "link";
  displayType: "icon" | "text";
  template: string; // <--- CHANGED TO STRING
}
export interface ChatTemplateData {
  id?: string;
  labelSE: string;
  contentSE: string;
  labelEN: string;
  contentEN: string;
  visibility: "private" | "public";
  ownerId: string;
  createdAt?: string;
  // Autocomplete metadata. Optional because Firestore docs created before the
  // feature existed simply lack the fields; every reader coalesces them.
  /** Tab offers the whole remaining template at once instead of one sentence. */
  completeWhole?: boolean;
  /** Short codes that offer this template's Swedish content when typed alone. */
  triggersSE?: string[];
  /** The same, for the English content. */
  triggersEN?: string[];
}

export type ModuleCopyConfig = CustomButton[];

export type CopyConfig = {
  [key: string]: ModuleCopyConfig | undefined;
};