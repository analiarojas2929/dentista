export type Service = { id: string; slug: string; name: string; description: string; duration: string; deposit: number; icon: "scan" | "sparkles" | "smile" | "activity" | "clock" };
// UI seed values; the server validates and charges the amount stored in Supabase.
export const services: Service[] = [
  { id: "evaluation", slug: "evaluacion-dental", name: "Evaluación dental", description: "Una primera revisión para conocer tus necesidades y conversar sobre las alternativas de tratamiento.", duration: "15–30 min", deposit: 5000, icon: "scan" },
  { id: "veneer", slug: "carilla-directa", name: "Carilla directa", description: "Tratamiento estético personalizado por diente, evaluado según cada caso.", duration: "60 min / diente", deposit: 15000, icon: "sparkles" },
  { id: "veneers", slug: "carillas-multiples", name: "Carillas múltiples", description: "Planificación de varias carillas en una sesión coordinada.", duration: "90–120 min", deposit: 25000, icon: "smile" },
  { id: "surgery", slug: "cirugia-dental", name: "Cirugía dental", description: "Atención quirúrgica con evaluación y planificación profesional previa.", duration: "60–90 min", deposit: 20000, icon: "activity" },
  { id: "orthodontics", slug: "control-ortodoncia", name: "Control de ortodoncia", description: "Seguimiento periódico para revisar el avance de tu tratamiento.", duration: "30 min", deposit: 5000, icon: "clock" },
];
export const clp = (amount: number) => new Intl.NumberFormat("es-CL", { style: "currency", currency: "CLP", maximumFractionDigits: 0 }).format(amount);
