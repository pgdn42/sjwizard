import type { FormData } from "../types";

export const emptyForms = (): FormData => ({
  ersattning: {
    caseNumber: "",
    decision: "",
    trainNumber: "",
    departureDate: "",
    departureStation: "",
    arrivalStation: "",
    delay: "",
    producer: "",
    subCases: [],
  },
  merkostnader: { caseNumber: "", category: "", decision: "", compensation: "", subCases: [] },
  ticket: { bookingNumber: "", cardNumber: "", cost: "" },
  templates: { selectedTemplate: "", templateContent: "" },
  notes: { bookingNumber: "", newBookingNumber: "", extraNote: "", notesContent: "" },
});

/** A made-up case from today, for the first visit. */
export function demoForms(): FormData {
  const forms = emptyForms();
  return {
    ...forms,
    ersattning: {
      ...forms.ersattning,
      caseNumber: "1-10125930276",
      decision: "50%",
      trainNumber: "429",
      departureDate: new Date().toLocaleDateString("sv-SE"),
    },
  };
}
