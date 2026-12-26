import { Briefcase } from "lucide-react";
import { defineMod } from "../mods/defineMod.ts";

export default defineMod({
  id: "crm", name: "CRM", wordmark: ["C", "RM"], icon: Briefcase, order: 80, defaultOn: true,
  about: "Your clients in one simple list: website enquiries, next steps and notes.",
  keywords: "crm clients customers contacts leads deals pipeline enquiries quotes sales",
  load: () => import("./CrmRoom").then(m => m.CrmRoom),
});
