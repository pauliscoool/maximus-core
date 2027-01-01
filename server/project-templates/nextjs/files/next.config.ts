import type { NextConfig } from 'next';

const config: NextConfig = {
  // Stops "next dev" from writing extra instruction files into your project.
  agentRules: false,
  experimental: { agentUpgrade: false },
};

export default config;
