export const PLANS = [
  { id: "free", name: "Free", priceCents: 0, commandsPerMonth: 100, blurb: "Try the hosted bridge with your own LLM key." },
  { id: "starter", name: "Starter", priceCents: 500, commandsPerMonth: 3000, blurb: "For solo designers and indie makers." },
  { id: "pro", name: "Pro", priceCents: 1500, commandsPerMonth: 15000, blurb: "For busy product teams and agencies." },
];

export function getPlan(id) {
  return PLANS.find((plan) => plan.id === id) ?? PLANS[0];
}

export const DONATION_AMOUNTS = [300, 500, 1000, 2500];
