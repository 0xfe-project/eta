import { artifactsMessages } from "./artifacts";
import { channelsMessages } from "./channels";
import { chatMessages } from "./chat";
import { commonMessages } from "./common";
import { connectionMessages } from "./connection";
import { conversationsMessages } from "./conversations";
import { diagnosticsMessages } from "./diagnostics";
import { filesMessages } from "./files";
import { machinesMessages } from "./machines";
import { modelSourcesMessages } from "./model-sources";
import { onboardingMessages } from "./onboarding";
import { pluginsMessages } from "./plugins";
import { routinesMessages } from "./routines";
import { settingsMessages } from "./settings";
import { skillsMessages } from "./skills";
import { tasksMessages } from "./tasks";
import { updatesMessages } from "./updates";
import { usageMessages } from "./usage";

export const clientMessageGroups = {
  artifacts: artifactsMessages,
  channels: channelsMessages,
  chat: chatMessages,
  common: commonMessages,
  connection: connectionMessages,
  conversations: conversationsMessages,
  diagnostics: diagnosticsMessages,
  files: filesMessages,
  machines: machinesMessages,
  modelSources: modelSourcesMessages,
  onboarding: onboardingMessages,
  plugins: pluginsMessages,
  routines: routinesMessages,
  settings: settingsMessages,
  skills: skillsMessages,
  tasks: tasksMessages,
  updates: updatesMessages,
  usage: usageMessages,
} as const;

export const clientMessages = {
  ...artifactsMessages,
  ...channelsMessages,
  ...chatMessages,
  ...commonMessages,
  ...connectionMessages,
  ...conversationsMessages,
  ...diagnosticsMessages,
  ...filesMessages,
  ...machinesMessages,
  ...modelSourcesMessages,
  ...onboardingMessages,
  ...pluginsMessages,
  ...routinesMessages,
  ...settingsMessages,
  ...skillsMessages,
  ...tasksMessages,
  ...updatesMessages,
  ...usageMessages,
};
