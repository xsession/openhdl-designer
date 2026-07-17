export const tabs = [
  "Block Diagram",
  "State Machine",
  "Truth Table",
  "HDL",
  "Problems",
  "Tools",
] as const;

export type Tab = (typeof tabs)[number];
