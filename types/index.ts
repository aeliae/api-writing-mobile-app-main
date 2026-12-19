// Core data types for the creative writing assistant

export type MemoryMode = 'smart' | 'full' | 'curated';

export const DEFAULT_MEMORY_MODE: MemoryMode = 'smart';

export interface Project {
  id: string;
  name: string;
  createdAt: string;
  updatedAt: string;
  systemPrompt: string;
  storyOutline: string;
  memoryMode: MemoryMode;
}

export interface ChatThread {
  id: string;
  projectId: string;
  title: string;
  parentThreadId?: string;
  branchFromMessageId?: string;
  /** Compact summary of older conversation turns used for request context. */
  contextSummary?: string;
  /** Number of transcript messages represented by contextSummary. */
  contextSummaryMessageCount?: number;
  /** Metadata for the most recent assistant response, populated when loading a thread list. */
  lastMessageModelId?: string;
  lastMessageCost?: string;
  createdAt: string;
  updatedAt: string;
}

export interface Message {
  id: string;
  projectId: string;
  threadId: string;
  role: 'system' | 'user' | 'assistant';
  content: string;
  createdAt: string;
  tokens?: number;
  modelId?: string;
  cost?: string;
}

export interface MemoryEntry {
  id: string;
  projectId: string;
  title: string;
  content: string;
  enabled: boolean;
  pinned?: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface ProjectFile {
  id: string;
  projectId: string;
  name: string;
  mimeType: string;
  size: number;
  content: string;
  enabled: boolean;
  summary?: string;
  keywords?: string[];
  chunkCount?: number;
  processingStatus?: 'ready' | 'processing' | 'error';
  errorMessage?: string;
  includeMode?: 'auto' | 'summary_only' | 'full';
  createdAt: string;
  updatedAt: string;
}

export interface ProjectFileChunk {
  id: string;
  projectId: string;
  fileId: string;
  index: number;
  title?: string;
  content: string;
  summary?: string;
  keywords?: string[];
  enabled: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface Settings {
  openRouterApiKey: string;
  selectedModel: string;
  maxOutputTokens: number;
  temperature: number;
  theme: 'light' | 'dark' | 'system';
}

export const DEFAULT_MAX_OUTPUT_TOKENS = 20000;
export const MIN_MAX_OUTPUT_TOKENS = 256;
export const MAX_MAX_OUTPUT_TOKENS = 100000;
export const DEFAULT_TEMPERATURE = 0.7;
export const MIN_TEMPERATURE = 0;
export const MAX_TEMPERATURE = 2;

export type ModelServiceTier = 'auto' | 'default' | 'flex' | 'priority' | 'scale';
export type ModelReasoningEffort = 'none' | 'minimal' | 'low' | 'medium' | 'high' | 'xhigh';

export interface ModelOption {
  id: string;
  name: string;
  provider: string;
  contextLength: string;
  inputCost: string;
  outputCost: string;
  serviceTier?: ModelServiceTier;
  reasoningEffort?: ModelReasoningEffort;
}

export interface ApiUsage {
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  cost?: string;
  /** Prompt tokens served from the provider's cache, when reported. */
  cachedTokens?: number;
  /** Prompt tokens written to the provider's cache, when reported. */
  cacheWriteTokens?: number;
  /** Provider-reported cache discount, when available. */
  cacheDiscount?: number;
  /** Model that produced this usage record. */
  modelId?: string;
  /** Distinguishes normal chat completions from background compaction. */
  requestKind?: 'chat' | 'summary';
}

export interface ChatResponse {
  message: Message;
  usage: ApiUsage;
}

export const DEFAULT_SYSTEM_PROMPTS = {
  fantasy: `You are a creative writing assistant specializing in fantasy world-building. Help the user craft immersive fantasy worlds with rich lore, complex characters, and compelling magic systems. Provide detailed suggestions that maintain consistency and internal logic.`,
  noir: `You are a gritty noir fiction editor. Help craft hard-boiled narratives with sharp dialogue, atmospheric descriptions, and morally complex characters. Keep prose punchy and tension high.`,
  coach: `You are a supportive creative writing coach. Encourage the writer, provide constructive feedback, and help overcome blocks. Focus on their strengths while gently suggesting improvements. Celebrate their unique voice.`,
  general: `You are a creative writing assistant. Help the writer develop their story, characters, and prose. Be encouraging while providing honest, constructive feedback. Adapt your style to match the genre and tone they're working in.`,
};

export const AVAILABLE_MODELS: ModelOption[] = [
  { id: 'anthropic/claude-3-haiku', name: 'Claude 3 Haiku', provider: 'Anthropic', contextLength: '200K', inputCost: '$0.25', outputCost: '$1.25' },
  { id: 'anthropic/claude-3.5-sonnet', name: 'Claude 3.5 Sonnet', provider: 'Anthropic', contextLength: '200K', inputCost: '$6', outputCost: '$30' },
  { id: 'deepseek/deepseek-v4-pro', name: 'DeepSeek V4 Pro 0423', provider: 'DeepSeek', contextLength: '1M', inputCost: '$1.28', outputCost: '$2.56' },
  { id: 'deepseek/deepseek-v4-pro-0813', name: 'DeepSeek V4 Pro 0813', provider: 'DeepSeek', contextLength: '1M', inputCost: '$0.111', outputCost: '$4.44' },
  { id: 'deepseek/deepseek-v4-flash', name: 'DeepSeek V4 Flash 0423', provider: 'DeepSeek', contextLength: '1M', inputCost: '$0.09', outputCost: '$0.18' },
  { id: 'deepseek/deepseek-v4-flash-0731', name: 'DeepSeek V4 Flash 0731', provider: 'DeepSeek', contextLength: '1M', inputCost: '$0.0456', outputCost: '$0.30' },
  { id: 'deepseek/deepseek-v4.1-flash', name: 'DeepSeek V4.1 Flash', provider: 'DeepSeek', contextLength: '1M', inputCost: '$0.0507', outputCost: '$0.2028' },
  { id: 'google/gemini-pro-1.5', name: 'Gemini Pro 1.5', provider: 'Google', contextLength: '1M', inputCost: '$1.25', outputCost: '$5' },
  { id: 'google/gemini-4-argon', name: 'Gemini 4 Argon', provider: 'Google', contextLength: '1M', inputCost: '$2', outputCost: '$10', serviceTier: 'flex' },
  { id: 'google/gemini-4-carbon', name: 'Gemini 4 Carbon', provider: 'Google', contextLength: '1M', inputCost: '$2', outputCost: '$10', serviceTier: 'flex', reasoningEffort: 'low' },
  { id: 'google/gemini-4-neon', name: 'Gemini 4 Neon', provider: 'Google', contextLength: '1M', inputCost: '$1.50', outputCost: '$7.50', serviceTier: 'flex', reasoningEffort: 'low' },
  { id: 'google/gemini-4-hydrogen', name: 'Gemini 4 Hydrogen', provider: 'Google', contextLength: '1M', inputCost: '$0.75', outputCost: '$3.75', serviceTier: 'flex', reasoningEffort: 'medium' },
  { id: 'google/gemini-helium', name: 'Gemini Helium', provider: 'Google', contextLength: '1M', inputCost: '$0.75', outputCost: '$3.75', serviceTier: 'flex' },
  { id: 'google/gemma-4-31b-it:free', name: 'Gemma 4 31B (Free)', provider: 'Google', contextLength: '262K', inputCost: 'Free', outputCost: 'Free' },
  { id: 'google/gemma-4-31b-it', name: 'Gemma 4 31B (Paid)', provider: 'Google', contextLength: '262K', inputCost: '$0.20', outputCost: '$0.40' },
  { id: 'meta-llama/llama-3.1-70b-instruct', name: 'Llama 3.1 70B', provider: 'Meta', contextLength: '128K', inputCost: '$0.72', outputCost: '$0.72' },
  { id: 'minimax/minimax-m2.7', name: 'MiniMax M2.7', provider: 'MiniMax', contextLength: '205K', inputCost: '$0.60', outputCost: '$1.80' },
  { id: 'mistralai/mistral-large', name: 'Mistral Large', provider: 'Mistral AI', contextLength: '128K', inputCost: '$2', outputCost: '$6' },
  { id: 'moonshotai/kimi-k2.6', name: 'Kimi K2.6 (Paid)', provider: 'Moonshot AI', contextLength: '262K', inputCost: '$0.65', outputCost: '$3.41' },
  { id: 'moonshotai/kimi-k3', name: 'Kimi K3', provider: 'Moonshot AI', contextLength: '1M', inputCost: '$0.192', outputCost: '$16' },
  { id: 'moonshotai/kimi-k3.1-pro', name: 'Kimi K3.1 Pro', provider: 'Moonshot AI', contextLength: '1M', inputCost: '$0.2403', outputCost: '$8.402' },
  { id: 'openai/gpt-4o', name: 'GPT-4o', provider: 'OpenAI', contextLength: '128K', inputCost: '$2.50', outputCost: '$10' },
  { id: 'openai/gpt-4o-mini', name: 'GPT-4o Mini', provider: 'OpenAI', contextLength: '128K', inputCost: '$0.15', outputCost: '$0.60' },
  { id: 'z-ai/glm-4-32b', name: 'GLM-4 32B', provider: 'Z.ai', contextLength: '128K', inputCost: '$0.10', outputCost: '$0.10' },
  { id: 'z-ai/glm-4.5-air', name: 'GLM-4.5 Air', provider: 'Z.ai', contextLength: '131K', inputCost: '$0.13', outputCost: '$0.85' },
  { id: 'z-ai/glm-4.5-air:free', name: 'GLM-4.5 Air (Free)', provider: 'Z.ai', contextLength: '131K', inputCost: 'Free', outputCost: 'Free' },
  { id: 'z-ai/glm-4.5', name: 'GLM-4.5', provider: 'Z.ai', contextLength: '131K', inputCost: '$0.60', outputCost: '$2.20' },
  { id: 'z-ai/glm-4.5v', name: 'GLM-4.5V', provider: 'Z.ai', contextLength: '66K', inputCost: '$0.60', outputCost: '$1.80' },
  { id: 'z-ai/glm-4.6', name: 'GLM-4.6', provider: 'Z.ai', contextLength: '203K', inputCost: '$0.50', outputCost: '$2.00' },
  { id: 'z-ai/glm-4.6v', name: 'GLM-4.6V', provider: 'Z.ai', contextLength: '131K', inputCost: '$0.30', outputCost: '$0.90' },
  { id: 'z-ai/glm-4.7', name: 'GLM-4.7', provider: 'Z.ai', contextLength: '203K', inputCost: '$0.60', outputCost: '$2.20' },
  { id: 'z-ai/glm-4.7-flash', name: 'GLM-4.7 Flash', provider: 'Z.ai', contextLength: '203K', inputCost: '$0.0605', outputCost: '$0.40' },
  { id: 'z-ai/glm-5', name: 'GLM-5', provider: 'Z.ai', contextLength: '203K', inputCost: '$1', outputCost: '$3.20' },
  { id: 'z-ai/glm-5.2', name: 'GLM-5.2', provider: 'Z.ai', contextLength: '1M', inputCost: '$0.62', outputCost: '$2.42' },
  { id: 'z-ai/glm-5-turbo', name: 'GLM-5 Turbo', provider: 'Z.ai', contextLength: '203K', inputCost: '$1.20', outputCost: '$4.00' },
  { id: 'z-ai/glm-5.1', name: 'GLM-5.1', provider: 'Z.ai', contextLength: '203K', inputCost: '$1.40', outputCost: '$4.40' },
  { id: 'z-ai/glm-5v-turbo', name: 'GLM-5V Turbo', provider: 'Z.ai', contextLength: '203K', inputCost: '$1.20', outputCost: '$4.00' },
];

export const QUICK_ACTIONS = [
  { id: 'continue', label: 'Continue writing', prompt: 'Please continue the story from where we left off. Maintain the same style and tone.' },
  { id: 'dialogue', label: 'Suggest dialogue', prompt: 'Suggest natural, engaging dialogue for this scene. Make it feel authentic to the characters.' },
  { id: 'setting', label: 'Describe setting', prompt: 'Write a vivid, atmospheric description of the current setting. Engage all the senses.' },
  { id: 'plot-holes', label: 'Find plot holes', prompt: 'Analyze the story so far and identify any potential plot holes, inconsistencies, or areas that need more development.' },
  { id: 'rewrite', label: 'Rewrite last paragraph', prompt: 'Rewrite the last paragraph to improve prose quality, clarity, and emotional impact.' },
];
