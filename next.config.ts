import type { NextConfig } from "next";

const config: NextConfig = {
  output: process.env.WADE_STATIC_EXPORT === "1" ? "export" : undefined,
};

export default config;
