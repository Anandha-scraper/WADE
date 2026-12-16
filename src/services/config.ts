export const demoEnabled = (process.env.WADE_WORKSPACE_MODE ?? "demo") === "demo";
export const adminDemoEnabled = demoEnabled &&
  (process.env.WADE_DEMO_ADMIN ?? "enabled") === "enabled";
