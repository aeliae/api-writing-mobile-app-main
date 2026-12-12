import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  Project,
  ChatThread,
  Message,
  MemoryEntry,
  ProjectFile,
  ProjectFileChunk,
  Settings,
  ApiUsage,
  AVAILABLE_MODELS,
  DEFAULT_MEMORY_MODE,
  DEFAULT_MAX_OUTPUT_TOKENS,
  MIN_MAX_OUTPUT_TOKENS,
  MAX_MAX_OUTPUT_TOKENS,
  DEFAULT_TEMPERATURE,
  MIN_TEMPERATURE,
  MAX_TEMPERATURE,
} from '@/types';
import { generateId } from '@/utils/helpers';

const KEYS = {
  PROJECTS: 'cw_projects',
  THREADS: 'cw_threads',
  MESSAGES: 'cw_messages',
  MESSAGE_THREAD_IDS: 'cw_message_thread_ids',
  LEGACY_MESSAGES_MIGRATED: 'cw_legacy_messages_migrated',
  MEMORIES: 'cw_memories',
  PROJECT_FILES: 'cw_project_files',
  PROJECT_FILE_CHUNKS: 'cw_project_file_chunks',
  SETTINGS: 'cw_settings',
};

const DEFAULT_THREAD_TITLE = 'Main Chat';
const AUTO_TITLE_MAX_LENGTH = 48;

type UnknownRecord = Record<string, unknown>;

export interface StorageDiagnosticsReport {
  generatedAt: string;
  keyStats: {
    allKeyCount: number;
    relevantKeys: string[];
    relevantKeySizes: Array<{ key: string; serializedLength: number }>;
    totalRelevantSerializedLength: number;
  };
  projects: {
    count: number;
    ids: string[];
  };
  threads: {
    count: number;
    ids: string[];
  };
  legacyMessages: {
    keyPresent: boolean;
    serializedLength: number;
    normalizedMessageCount: number;
    topLevelKind: 'missing' | 'invalid' | 'array' | 'object' | 'primitive';
    topLevelArrayLength?: number;
    topLevelKeys?: string[];
    deepExtractedMessageCount: number;
    nestedArraySamples: Array<{
      path: string;
      length: number;
      sampleKeys: string[];
    }>;
  };
  shardedMessages: {
    indexedThreadIds: string[];
    shardThreadIds: string[];
    shardCount: number;
    normalizedMessageCount: number;
    totalSerializedLength: number;
  };
  threadBreakdown: Array<{
    threadId: string;
    projectId: string;
    title: string;
    messageCount: number;
    shardPresent: boolean;
  }>;
  mismatches: {
    threadsWithoutMessages: string[];
    shardThreadIdsWithoutThreadRecord: string[];
    unindexedShardThreadIds: string[];
    indexedThreadIdsWithoutShard: string[];
    legacyThreadIdsWithoutThreadRecord: string[];
  };
  likelyIssues: string[];
}

const APP_BACKUP_VERSION = 1;
const API_USAGE_KEY = 'cw_api_usage';
const APP_STORAGE_KEY_PREFIX = 'cw_';

export interface AppBackupMeta {
  version: number;
  app: string;
  exportedAt: string;
}

export interface AppBackupSnapshot {
  meta: AppBackupMeta;
  projects: Project[];
  threads: ChatThread[];
  messages: Message[];
  memories: MemoryEntry[];
  files: ProjectFile[];
  fileChunks: ProjectFileChunk[];
  settings: Settings;
  apiUsage: ApiUsage[];
}

export interface AppBackupSummary {
  generatedAt: string;
  projectCount: number;
  threadCount: number;
  messageCount: number;
  memoryCount: number;
  fileCount: number;
  fileChunkCount: number;
  apiUsageCount: number;
  includesApiKey: boolean;
}

function isRecord(value: unknown): value is UnknownRecord {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function parseStoredJson(data: string | null): unknown {
  if (!data) return null;
  return JSON.parse(data);
}

function parseStoredCollection(data: string | null, preferredKeys: string[] = []): unknown[] {
  if (!data) return [];

  const parsed = parseStoredJson(data);

  if (Array.isArray(parsed)) {
    return parsed;
  }

  if (!isRecord(parsed)) {
    return [];
  }

  for (const key of preferredKeys) {
    const candidate = parsed[key];
    if (Array.isArray(candidate)) {
      return candidate;
    }

    if (isRecord(candidate)) {
      const nestedValues = Object.values(candidate);
      if (nestedValues.every(item => isRecord(item))) {
        return nestedValues;
      }
    }
  }

  const values = Object.values(parsed);
  if (values.every(item => isRecord(item))) {
    return values;
  }

  return [];
}

function readString(...values: unknown[]): string | undefined {
  for (const value of values) {
    if (typeof value === 'string') {
      const trimmed = value.trim();
      if (trimmed) {
        return trimmed;
      }
    }
  }

  return undefined;
}

function dedupeMessages(messages: Message[]): Message[] {
  const seen = new Set<string>();
  const deduped: Message[] = [];

  for (const message of messages) {
    if (seen.has(message.id)) continue;
    seen.add(message.id);
    deduped.push(message);
  }

  return deduped;
}

function readText(...values: unknown[]): string | undefined {
  for (const value of values) {
    if (typeof value === 'string') {
      return value;
    }
  }

  return undefined;
}

function readBoolean(...values: unknown[]): boolean | undefined {
  for (const value of values) {
    if (typeof value === 'boolean') {
      return value;
    }

    if (typeof value === 'string') {
      const normalized = value.trim().toLowerCase();
      if (normalized === 'true') return true;
      if (normalized === 'false') return false;
    }

    if (typeof value === 'number') {
      if (value === 1) return true;
      if (value === 0) return false;
    }
  }

  return undefined;
}

function readNumber(...values: unknown[]): number | undefined {
  for (const value of values) {
    if (typeof value === 'number' && Number.isFinite(value)) {
      return value;
    }

    if (typeof value === 'string') {
      const parsed = Number(value);
      if (Number.isFinite(parsed)) {
        return parsed;
      }
    }
  }

  return undefined;
}

function readStringArray(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined;

  return value
    .filter((item): item is string => typeof item === 'string')
    .map(item => item.trim())
    .filter(item => item.length > 0);
}

function readDate(...values: unknown[]): string | undefined {
  for (const value of values) {
    if (typeof value !== 'string') continue;

    const timestamp = new Date(value).getTime();
    if (!Number.isNaN(timestamp)) {
      return new Date(timestamp).toISOString();
    }
  }

  return undefined;
}

function normalizeMemoryMode(value: unknown): Project['memoryMode'] {
  if (typeof value !== 'string') return DEFAULT_MEMORY_MODE;

  const normalized = value.trim().toLowerCase();
  if (normalized === 'full' || normalized === 'curated' || normalized === 'smart') {
    return normalized;
  }

  return DEFAULT_MEMORY_MODE;
}

function dedupeById<T extends { id: string }>(items: T[]): T[] {
  const seen = new Set<string>();
  const deduped: T[] = [];

  for (const item of items) {
    if (seen.has(item.id)) continue;
    seen.add(item.id);
    deduped.push(item);
  }

  return deduped;
}

function normalizeStoredProject(raw: unknown): Project | null {
  if (!isRecord(raw)) return null;

  const id = readString(raw.id, raw.projectId, raw.project_id);
  const name = readString(raw.name, raw.title);
  if (!id || !name) return null;

  const createdAt = readDate(raw.createdAt, raw.created_at, raw.timestamp) || new Date().toISOString();
  const updatedAt = readDate(raw.updatedAt, raw.updated_at, raw.lastUpdated, raw.timestamp, raw.createdAt) || createdAt;

  return {
    id,
    name,
    createdAt,
    updatedAt,
    systemPrompt: readText(raw.systemPrompt, raw.system_prompt) || '',
    storyOutline: readText(raw.storyOutline, raw.story_outline) || '',
    memoryMode: normalizeMemoryMode(readString(raw.memoryMode, raw.memory_mode)),
  };
}

function normalizeStoredThread(raw: unknown): ChatThread | null {
  if (!isRecord(raw)) return null;

  const id = readString(raw.id, raw.threadId, raw.thread_id, raw.chatId, raw.chat_id);
  const projectId = readString(raw.projectId, raw.project_id, raw.projectID);
  if (!id || !projectId) return null;

  const createdAt = readDate(raw.createdAt, raw.created_at, raw.timestamp) || new Date().toISOString();
  const updatedAt = readDate(raw.updatedAt, raw.updated_at, raw.lastUpdated, raw.timestamp, raw.createdAt) || createdAt;

  return {
    id,
    projectId,
    title: readString(raw.title, raw.name, raw.threadTitle, raw.chatTitle) || DEFAULT_THREAD_TITLE,
    parentThreadId: readString(raw.parentThreadId, raw.parent_thread_id, raw.parentId),
    branchFromMessageId: readString(raw.branchFromMessageId, raw.branch_from_message_id, raw.fromMessageId),
    contextSummary: readText(raw.contextSummary, raw.context_summary),
    contextSummaryMessageCount: readNumber(
      raw.contextSummaryMessageCount,
      raw.context_summary_message_count,
    ),
    lastMessageModelId: readText(raw.lastMessageModelId, raw.last_message_model_id),
    lastMessageCost: readText(raw.lastMessageCost, raw.last_message_cost),
    createdAt,
    updatedAt,
  };
}

function normalizeStoredRole(value: unknown): Message['role'] | null {
  if (typeof value !== 'string') return null;

  const normalized = value.trim().toLowerCase();
  if (normalized === 'user' || normalized === 'assistant' || normalized === 'system') {
    return normalized;
  }

  if (normalized === 'human') return 'user';
  if (normalized === 'ai' || normalized === 'bot' || normalized === 'model') return 'assistant';
  return null;
}

function normalizeStoredMessage(raw: unknown, threadProjectMap: Map<string, string>): Message | null {
  if (!isRecord(raw)) return null;

  const id = readString(raw.id, raw.messageId, raw.message_id);
  const threadId = readString(
    raw.threadId,
    raw.thread_id,
    raw.chatId,
    raw.chat_id,
    raw.conversationId,
    raw.conversation_id
  ) || '';
  const projectId = readString(raw.projectId, raw.project_id, raw.projectID) || threadProjectMap.get(threadId);
  const role = normalizeStoredRole(raw.role ?? raw.sender ?? raw.author ?? raw.type);
  const content = readText(raw.content, raw.text, raw.message, raw.body, raw.output);

  if (!id || !projectId || !role || content === undefined) {
    return null;
  }

  const createdAt = readDate(raw.createdAt, raw.created_at, raw.timestamp, raw.date) || new Date().toISOString();
  const tokens = readNumber(raw.tokens, raw.tokenCount, raw.token_count, raw.completionTokens);
  const modelId = readText(raw.modelId, raw.model_id, raw.model);
  const cost = readText(raw.cost, raw.price);

  return {
    id,
    projectId,
    threadId,
    role,
    content,
    createdAt,
    ...(tokens !== undefined ? { tokens } : {}),
    ...(modelId !== undefined ? { modelId } : {}),
    ...(cost !== undefined ? { cost } : {}),
  };
}

function normalizeStoredMemory(raw: unknown): MemoryEntry | null {
  if (!isRecord(raw)) return null;

  const id = readString(raw.id, raw.memoryId, raw.memory_id);
  const projectId = readString(raw.projectId, raw.project_id, raw.projectID);
  const title = readString(raw.title, raw.name);
  const content = readText(raw.content, raw.text, raw.body, raw.note);

  if (!id || !projectId || !title || content === undefined) {
    return null;
  }

  const createdAt = readDate(raw.createdAt, raw.created_at, raw.timestamp) || new Date().toISOString();
  const updatedAt = readDate(raw.updatedAt, raw.updated_at, raw.lastUpdated, raw.timestamp, raw.createdAt) || createdAt;

  return {
    id,
    projectId,
    title,
    content,
    enabled: readBoolean(raw.enabled, raw.isEnabled, raw.active) ?? true,
    pinned: readBoolean(raw.pinned, raw.isPinned, raw.priorityPinned) ?? false,
    createdAt,
    updatedAt,
  };
}

function normalizeStoredIncludeMode(value: unknown): ProjectFile['includeMode'] {
  if (typeof value !== 'string') return undefined;

  const normalized = value.trim().toLowerCase();
  if (normalized === 'auto' || normalized === 'summary_only' || normalized === 'full') {
    return normalized;
  }

  if (normalized === 'summary') return 'summary_only';
  return undefined;
}

function normalizeStoredProcessingStatus(value: unknown): ProjectFile['processingStatus'] {
  if (typeof value !== 'string') return undefined;

  const normalized = value.trim().toLowerCase();
  if (normalized === 'ready' || normalized === 'processing' || normalized === 'error') {
    return normalized;
  }

  return undefined;
}

function normalizeStoredProjectFile(raw: unknown): ProjectFile | null {
  if (!isRecord(raw)) return null;

  const id = readString(raw.id, raw.fileId, raw.file_id);
  const projectId = readString(raw.projectId, raw.project_id, raw.projectID);
  const name = readString(raw.name, raw.filename, raw.fileName, raw.title);
  const content = readText(raw.content, raw.text, raw.body);

  if (!id || !projectId || !name || content === undefined) {
    return null;
  }

  const createdAt = readDate(raw.createdAt, raw.created_at, raw.timestamp) || new Date().toISOString();
  const updatedAt = readDate(raw.updatedAt, raw.updated_at, raw.lastUpdated, raw.timestamp, raw.createdAt) || createdAt;

  return {
    id,
    projectId,
    name,
    mimeType: readString(raw.mimeType, raw.mime_type, raw.type) || 'text/plain',
    size: Math.max(0, readNumber(raw.size, raw.fileSize, raw.file_size, content.length) || 0),
    content,
    enabled: readBoolean(raw.enabled, raw.isEnabled, raw.active) ?? true,
    summary: readText(raw.summary, raw.description),
    keywords: readStringArray(raw.keywords),
    chunkCount: readNumber(raw.chunkCount, raw.chunk_count),
    processingStatus: normalizeStoredProcessingStatus(raw.processingStatus),
    errorMessage: readText(raw.errorMessage, raw.error_message),
    includeMode: normalizeStoredIncludeMode(raw.includeMode),
    createdAt,
    updatedAt,
  };
}

function normalizeStoredProjectFileChunk(raw: unknown): ProjectFileChunk | null {
  if (!isRecord(raw)) return null;

  const id = readString(raw.id, raw.chunkId, raw.chunk_id);
  const projectId = readString(raw.projectId, raw.project_id, raw.projectID);
  const fileId = readString(raw.fileId, raw.file_id);
  const index = readNumber(raw.index, raw.position, raw.order);
  const content = readText(raw.content, raw.text, raw.body);

  if (!id || !projectId || !fileId || index === undefined || content === undefined) {
    return null;
  }

  const createdAt = readDate(raw.createdAt, raw.created_at, raw.timestamp) || new Date().toISOString();
  const updatedAt = readDate(raw.updatedAt, raw.updated_at, raw.lastUpdated, raw.timestamp, raw.createdAt) || createdAt;

  return {
    id,
    projectId,
    fileId,
    index: Math.max(0, Math.floor(index)),
    title: readText(raw.title, raw.name),
    content,
    summary: readText(raw.summary, raw.description),
    keywords: readStringArray(raw.keywords),
    enabled: readBoolean(raw.enabled, raw.isEnabled, raw.active) ?? true,
    createdAt,
    updatedAt,
  };
}

function normalizeStoredSettings(raw: unknown): Settings {
  const defaults: Settings = {
    openRouterApiKey: '',
    selectedModel: 'openai/gpt-4o-mini',
    maxOutputTokens: DEFAULT_MAX_OUTPUT_TOKENS,
    temperature: DEFAULT_TEMPERATURE,
    theme: 'system',
  };

  if (!isRecord(raw)) {
    return defaults;
  }

  const theme = readString(raw.theme, raw.themeMode)?.toLowerCase();
  const selectedModel = readText(raw.selectedModel, raw.model, raw.modelId) || defaults.selectedModel;
  const maxOutputTokens = readNumber(
    raw.maxOutputTokens,
    raw.max_output_tokens,
    raw.maxTokens,
    raw.max_tokens,
  );
  const temperature = readNumber(raw.temperature);

  return {
    openRouterApiKey: readText(raw.openRouterApiKey, raw.apiKey, raw.api_key) || '',
    selectedModel: AVAILABLE_MODELS.some((model) => model.id === selectedModel) ? selectedModel : defaults.selectedModel,
    maxOutputTokens: maxOutputTokens === undefined
      ? defaults.maxOutputTokens
      : Math.min(MAX_MAX_OUTPUT_TOKENS, Math.max(MIN_MAX_OUTPUT_TOKENS, Math.floor(maxOutputTokens))),
    temperature: temperature === undefined
      ? defaults.temperature
      : Math.min(MAX_TEMPERATURE, Math.max(MIN_TEMPERATURE, temperature)),
    theme: theme === 'light' || theme === 'dark' || theme === 'system' ? theme : defaults.theme,
  };
}

function normalizeStoredApiUsage(raw: unknown): ApiUsage | null {
  if (!isRecord(raw)) return null;

  const promptTokens = readNumber(raw.promptTokens, raw.prompt_tokens);
  const completionTokens = readNumber(raw.completionTokens, raw.completion_tokens);
  const totalTokens = readNumber(raw.totalTokens, raw.total_tokens, raw.total);
  const cachedTokens = readNumber(raw.cachedTokens, raw.cached_tokens);
  const cacheWriteTokens = readNumber(raw.cacheWriteTokens, raw.cache_write_tokens);
  const cacheDiscount = readNumber(raw.cacheDiscount, raw.cache_discount);
  const modelId = readText(raw.modelId, raw.model_id);
  const requestKind = readText(raw.requestKind, raw.request_kind);

  if (promptTokens === undefined || completionTokens === undefined || totalTokens === undefined) {
    return null;
  }

  return {
    promptTokens: Math.max(0, promptTokens),
    completionTokens: Math.max(0, completionTokens),
    totalTokens: Math.max(0, totalTokens),
    cost: readText(raw.cost),
    cachedTokens: cachedTokens === undefined ? undefined : Math.max(0, cachedTokens),
    cacheWriteTokens: cacheWriteTokens === undefined ? undefined : Math.max(0, cacheWriteTokens),
    cacheDiscount,
    modelId,
    requestKind: requestKind === 'chat' || requestKind === 'summary' ? requestKind : undefined,
  };
}

function getDefaultBranchTitle(sourceThread: ChatThread, threads: ChatThread[]): string {
  const baseTitle = sourceThread.title.trim() || DEFAULT_THREAD_TITLE;
  const siblingCount = threads.filter(thread => thread.parentThreadId === sourceThread.id).length;
  return `${baseTitle} Branch ${siblingCount + 1}`;
}

function isAutoTitlePlaceholder(title?: string): boolean {
  const normalized = title?.trim() || '';
  if (!normalized) return true;

  return normalized === DEFAULT_THREAD_TITLE || /^Chat\s+\d+$/i.test(normalized);
}

function truncateThreadTitle(value: string, maxLength = AUTO_TITLE_MAX_LENGTH): string {
  if (value.length <= maxLength) {
    return value;
  }

  const truncated = value.slice(0, maxLength + 1);
  const lastSpace = truncated.lastIndexOf(' ');
  if (lastSpace >= Math.floor(maxLength * 0.6)) {
    return truncated.slice(0, lastSpace).trim();
  }

  return value.slice(0, maxLength).trim();
}

function generateAutoThreadTitle(messageContent: string): string {
  const cleaned = messageContent
    .replace(/\r/g, '\n')
    .split('\n')
    .map(line => line.trim())
    .find(line => line.length > 0)
    ?.replace(/^[-*#>\s]+/, '')
    .replace(/^(please\s+)?(can|could|would|will)\s+you\s+/i, '')
    .replace(/^help\s+me\s+/i, '')
    .replace(/^i\s+(want|need|am trying)\s+to\s+/i, '')
    .replace(/^let'?s\s+/i, '')
    .replace(/\s+/g, ' ')
    .trim() || '';

  const sentenceMatch = cleaned.match(/^(.{1,80}?[.!?])(?:\s|$)/);
  const candidate = (sentenceMatch?.[1] || cleaned)
    .replace(/[.!?]+$/, '')
    .trim();

  if (!candidate) {
    return '';
  }

  const titled = candidate.charAt(0).toUpperCase() + candidate.slice(1);
  return truncateThreadTitle(titled);
}

async function maybeAutoTitleThread(threadId: string, role: Message['role'], content: string, existingCount: number): Promise<void> {
  if (role !== 'user' || existingCount > 0) return;

  const nextTitle = generateAutoThreadTitle(content);
  if (!nextTitle) return;

  const threads = await getRawThreads();
  const index = threads.findIndex(thread => thread.id === threadId);
  if (index === -1) return;
  if (!isAutoTitlePlaceholder(threads[index].title)) return;

  threads[index] = {
    ...threads[index],
    title: nextTitle,
  };

  await saveThreads(threads);
}

function getThreadMessagesStorageKey(threadId: string): string {
  return `cw_messages_thread_${threadId}`;
}

async function getStoredMessageThreadIds(): Promise<string[]> {
  try {
    const data = await AsyncStorage.getItem(KEYS.MESSAGE_THREAD_IDS);
    return parseStoredCollection(data, ['threadIds', 'items'])
      .filter((value): value is string => typeof value === 'string' && value.trim().length > 0);
  } catch (error) {
    console.error('Error loading message thread index:', error);
    return [];
  }
}

async function saveStoredMessageThreadIds(threadIds: string[]): Promise<void> {
  const uniqueThreadIds = Array.from(new Set(threadIds.filter(id => id.trim().length > 0)));
  await AsyncStorage.setItem(KEYS.MESSAGE_THREAD_IDS, JSON.stringify(uniqueThreadIds));
}

async function getKnownMessageThreadIds(): Promise<string[]> {
  const indexedThreadIds = await getStoredMessageThreadIds();
  let shardThreadIds: string[] = [];
  try {
    const allKeys = await AsyncStorage.getAllKeys();
    shardThreadIds = allKeys
      .filter(key => key.startsWith('cw_messages_thread_'))
      .map(key => key.slice('cw_messages_thread_'.length))
      .filter(threadId => threadId.trim().length > 0);
  } catch (error) {
    console.error('Error scanning message shard keys:', error);
  }

  // The index is an optimization, not the source of truth. Include physical
  // shard keys as well so a partially-written index cannot hide a chat.
  const knownThreadIds = Array.from(new Set([...indexedThreadIds, ...shardThreadIds]));

  if (knownThreadIds.length !== indexedThreadIds.length || knownThreadIds.some(id => !indexedThreadIds.includes(id))) {
    try {
      await saveStoredMessageThreadIds(knownThreadIds);
    } catch (repairError) {
      console.error('Error repairing message thread index:', repairError);
    }
  }

  return knownThreadIds;
}

async function saveMessagesForThread(threadId: string, messages: Message[]): Promise<void> {
  const threadMessages = messages.filter(message => message.threadId === threadId);
  const knownThreadIds = await getKnownMessageThreadIds();

  if (threadMessages.length === 0) {
    await AsyncStorage.removeItem(getThreadMessagesStorageKey(threadId));
    if (knownThreadIds.includes(threadId)) {
      await saveStoredMessageThreadIds(knownThreadIds.filter(id => id !== threadId));
    }
    return;
  }

  await AsyncStorage.setItem(getThreadMessagesStorageKey(threadId), JSON.stringify(threadMessages));
  await saveStoredMessageThreadIds([...knownThreadIds, threadId]);
}

async function touchProject(projectId: string, updatedAt = new Date().toISOString()): Promise<void> {
  const projects = await getProjects();
  const index = projects.findIndex(p => p.id === projectId);
  if (index === -1) return;

  projects[index] = { ...projects[index], updatedAt };
  await saveProjects(projects);
}

async function getRawThreads(): Promise<ChatThread[]> {
  try {
    const data = await AsyncStorage.getItem(KEYS.THREADS);
    return parseStoredCollection(data, ['threads', 'items'])
      .map(normalizeStoredThread)
      .filter((thread): thread is ChatThread => thread !== null);
  } catch (error) {
    console.error('Error loading threads:', error);
    return [];
  }
}

async function saveThreads(threads: ChatThread[]): Promise<void> {
  await AsyncStorage.setItem(KEYS.THREADS, JSON.stringify(threads));
}

async function getRawMessagesFromSerialized(
  data: string | null,
  threadProjectMap: Map<string, string>
): Promise<Message[]> {
  return parseStoredCollection(data, ['messages', 'items'])
    .map(message => normalizeStoredMessage(message, threadProjectMap))
    .filter((message): message is Message => message !== null);
}

function extractMessagesRecursively(
  value: unknown,
  threadProjectMap: Map<string, string>,
  results: Message[],
  visited: Set<unknown>,
  depth = 0
): void {
  if (!value || depth > 8) return;
  if (typeof value !== 'object') return;
  if (visited.has(value)) return;
  visited.add(value);

  if (Array.isArray(value)) {
    for (const item of value) {
      extractMessagesRecursively(item, threadProjectMap, results, visited, depth + 1);
    }
    return;
  }

  const normalized = normalizeStoredMessage(value, threadProjectMap);
  if (normalized) {
    results.push(normalized);
  }

  for (const nested of Object.values(value)) {
    if (nested && typeof nested === 'object') {
      extractMessagesRecursively(nested, threadProjectMap, results, visited, depth + 1);
    }
  }
}

async function getDeepLegacyMessages(
  data: string | null,
  threadProjectMap: Map<string, string>
): Promise<Message[]> {
  if (!data) return [];

  try {
    const parsed = parseStoredJson(data);
    const results: Message[] = [];
    extractMessagesRecursively(parsed, threadProjectMap, results, new Set<unknown>());
    return dedupeMessages(results);
  } catch (error) {
    console.error('Error deeply scanning legacy messages:', error);
    return [];
  }
}

async function getRawMessagesFromLegacyStorage(): Promise<Message[]> {
  try {
    const threads = await getRawThreads();
    const threadProjectMap = new Map(threads.map(thread => [thread.id, thread.projectId]));
    const data = await AsyncStorage.getItem(KEYS.MESSAGES);
    const [directMessages, deepMessages] = await Promise.all([
      getRawMessagesFromSerialized(data, threadProjectMap),
      getDeepLegacyMessages(data, threadProjectMap),
    ]);
    return dedupeMessages([...directMessages, ...deepMessages]);
  } catch (error) {
    console.error('Error loading legacy messages:', error);
    return [];
  }
}

function summarizeNestedArrays(
  value: unknown,
  path = 'root',
  results: Array<{ path: string; length: number; sampleKeys: string[] }> = [],
  depth = 0
): Array<{ path: string; length: number; sampleKeys: string[] }> {
  if (!value || depth > 5 || results.length >= 12) {
    return results;
  }

  if (Array.isArray(value)) {
    const sampleObject = value.find(item => isRecord(item));
    results.push({
      path,
      length: value.length,
      sampleKeys: sampleObject ? Object.keys(sampleObject).slice(0, 8) : [],
    });

    for (let index = 0; index < Math.min(value.length, 4); index += 1) {
      summarizeNestedArrays(value[index], `${path}[${index}]`, results, depth + 1);
    }
    return results;
  }

  if (isRecord(value)) {
    for (const [key, nested] of Object.entries(value).slice(0, 12)) {
      summarizeNestedArrays(nested, `${path}.${key}`, results, depth + 1);
      if (results.length >= 12) {
        break;
      }
    }
  }

  return results;
}

async function getRawMessagesForThread(threadId: string): Promise<Message[] | null> {
  try {
    const threads = await getRawThreads();
    const threadProjectMap = new Map(threads.map(thread => [thread.id, thread.projectId]));
    const data = await AsyncStorage.getItem(getThreadMessagesStorageKey(threadId));
    if (data !== null) {
      return getRawMessagesFromSerialized(data, threadProjectMap);
    }

    const threadIds = await getKnownMessageThreadIds();
    if (threadIds.includes(threadId)) {
      return [];
    }

    return null;
  } catch (error) {
    console.error(`Error loading messages for thread ${threadId}:`, error);
    return null;
  }
}

async function getRawMessages(): Promise<Message[]> {
  const threadIds = await getKnownMessageThreadIds();

  if (threadIds.length > 0) {
    try {
      const threads = await getRawThreads();
      const threadProjectMap = new Map(threads.map(thread => [thread.id, thread.projectId]));
      const entries = await AsyncStorage.multiGet(threadIds.map(getThreadMessagesStorageKey));
      return entries.flatMap(([, data]) => parseStoredCollection(data, ['messages', 'items']))
        .map(message => normalizeStoredMessage(message, threadProjectMap))
        .filter((message): message is Message => message !== null);
    } catch (error) {
      console.error('Error loading sharded messages:', error);

      // Some AsyncStorage implementations fail on a large multiGet even
      // though individual keys remain readable. Retry per shard before using
      // the legacy blob. Most importantly, do not call saveMessages() from a
      // failure path: doing so could prune healthy shards that were omitted
      // from the failed read.
      try {
        const threads = await getRawThreads();
        const threadProjectMap = new Map(threads.map(thread => [thread.id, thread.projectId]));
        const entries = await Promise.all(
          threadIds.map(async threadId => {
            try {
              return [threadId, await AsyncStorage.getItem(getThreadMessagesStorageKey(threadId))] as const;
            } catch (shardError) {
              console.error(`Error loading message shard ${threadId}:`, shardError);
              return [threadId, null] as const;
            }
          })
        );

        return entries.flatMap(([, data]) => parseStoredCollection(data, ['messages', 'items']))
          .map(message => normalizeStoredMessage(message, threadProjectMap))
          .filter((message): message is Message => message !== null);
      } catch (fallbackError) {
        console.error('Error loading message shards individually:', fallbackError);
      }
    }
  }

  const legacyMessages = await getRawMessagesFromLegacyStorage();

  // Keep the legacy fallback read-only. A partial shard read must never
  // overwrite the newer per-thread storage with only legacy messages.
  return legacyMessages;
}

async function migrateLegacyMessagesToThreads(): Promise<void> {
  try {
    const migrationState = await AsyncStorage.getItem(KEYS.LEGACY_MESSAGES_MIGRATED);
    if (migrationState === '1') return;
  } catch (error) {
    console.error('Error checking legacy message migration state:', error);
  }

  const [projects, existingThreads, existingMessages] = await Promise.all([
    getProjects(),
    getRawThreads(),
    getRawMessages(),
  ]);

  if (existingMessages.length === 0) {
    await AsyncStorage.setItem(KEYS.LEGACY_MESSAGES_MIGRATED, '1');
    return;
  }

  const threadMap = new Map(existingThreads.map(thread => [thread.id, thread]));
  const projectThreadMap = new Map<string, ChatThread[]>();
  for (const thread of existingThreads) {
    const threads = projectThreadMap.get(thread.projectId) || [];
    threads.push(thread);
    projectThreadMap.set(thread.projectId, threads);
  }

  let threadsChanged = false;
  let messagesChanged = false;
  const nextThreads = [...existingThreads];
  const ensureProjectThread = (projectId: string, preferredThreadId?: string, fallbackDate?: string): ChatThread => {
    const projectThreads = projectThreadMap.get(projectId) || [];

    if (preferredThreadId) {
      const existingThread = threadMap.get(preferredThreadId);
      if (existingThread) {
        return existingThread;
      }
    }

    if (!preferredThreadId && projectThreads.length > 0) {
      return projectThreads[0];
    }

    const project = projects.find(p => p.id === projectId);
    const createdAt = fallbackDate || project?.updatedAt || new Date().toISOString();
    const thread: ChatThread = {
      id: preferredThreadId || generateId(),
      projectId,
      title: DEFAULT_THREAD_TITLE,
      createdAt,
      updatedAt: project?.updatedAt || createdAt,
    };

    nextThreads.push(thread);
    threadMap.set(thread.id, thread);
    projectThreadMap.set(projectId, [...projectThreads, thread]);
    threadsChanged = true;
    return thread;
  };

  const bumpThreadTimestamp = (thread: ChatThread, candidateDate?: string) => {
    if (!candidateDate) return;

    const candidateTime = new Date(candidateDate).getTime();
    const currentTime = new Date(thread.updatedAt).getTime();
    if (Number.isNaN(candidateTime) || candidateTime <= currentTime) return;

    thread.updatedAt = new Date(candidateTime).toISOString();
    threadsChanged = true;
  };

  const nextMessages = existingMessages.map((message) => {
    const fallbackDate = message.createdAt || new Date().toISOString();

    // Recover orphaned messages whose thread ids no longer exist in storage.
    if (message.threadId) {
      const thread = ensureProjectThread(message.projectId, message.threadId, fallbackDate);
      bumpThreadTimestamp(thread, fallbackDate);
      return message;
    }

    const thread = ensureProjectThread(message.projectId, undefined, fallbackDate);
    bumpThreadTimestamp(thread, fallbackDate);

    messagesChanged = true;
    return { ...message, threadId: thread.id };
  });

  if (threadsChanged) {
    await saveThreads(nextThreads);
  }

  if (messagesChanged) {
    await saveMessages(nextMessages);
  }

  await AsyncStorage.setItem(KEYS.LEGACY_MESSAGES_MIGRATED, '1');
}

// Project operations
export async function getProjects(): Promise<Project[]> {
  try {
    const data = await AsyncStorage.getItem(KEYS.PROJECTS);
    return parseStoredCollection(data, ['projects', 'items'])
      .map(normalizeStoredProject)
      .filter((project): project is Project => project !== null);
  } catch (error) {
    console.error('Error loading projects:', error);
    return [];
  }
}

export async function getProjectById(projectId: string): Promise<Project | null> {
  const projects = await getProjects();
  return projects.find(project => project.id === projectId) || null;
}

export async function saveProjects(projects: Project[]): Promise<void> {
  await AsyncStorage.setItem(KEYS.PROJECTS, JSON.stringify(projects));
}

export async function createProject(name: string, systemPrompt?: string): Promise<Project> {
  const projects = await getProjects();
  const newProject: Project = {
    id: generateId(),
    name,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    systemPrompt: systemPrompt || '',
    storyOutline: '',
    memoryMode: DEFAULT_MEMORY_MODE,
  };
  projects.push(newProject);
  await saveProjects(projects);
  return newProject;
}

export async function updateProject(id: string, updates: Partial<Project>): Promise<void> {
  const projects = await getProjects();
  const index = projects.findIndex(p => p.id === id);
  if (index !== -1) {
    projects[index] = { ...projects[index], ...updates, updatedAt: new Date().toISOString() };
    await saveProjects(projects);
  }
}

export async function deleteProject(id: string): Promise<void> {
  const projects = await getProjects();
  await saveProjects(projects.filter(p => p.id !== id));
  const threads = await getRawThreads();
  const deletedThreadIds = threads.filter(t => t.projectId === id).map(thread => thread.id);
  await saveThreads(threads.filter(t => t.projectId !== id));
  const messages = await getRawMessages();
  await saveMessages(messages.filter(msg => msg.projectId !== id));
  if (deletedThreadIds.length > 0) {
    await AsyncStorage.multiRemove(deletedThreadIds.map(getThreadMessagesStorageKey));
  }
  const memories = await getAllMemories();
  await saveMemories(memories.filter(m => m.projectId !== id));
  const files = await getAllFiles();
  await saveFiles(files.filter(f => f.projectId !== id));
  const chunks = await getAllFileChunks();
  await saveFileChunks(chunks.filter(c => c.projectId !== id));
}

// Thread operations
export async function getAllThreads(): Promise<ChatThread[]> {
  await migrateLegacyMessagesToThreads();
  return getRawThreads();
}

export async function getThreadById(threadId: string): Promise<ChatThread | null> {
  const threads = await getAllThreads();
  return threads.find(thread => thread.id === threadId) || null;
}

export async function getProjectThreads(projectId: string): Promise<ChatThread[]> {
  return (await getAllThreads())
    .filter(thread => thread.projectId === projectId)
    .sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime());
}

export async function createThread(projectId: string, title = DEFAULT_THREAD_TITLE): Promise<ChatThread> {
  const threads = await getAllThreads();
  const timestamp = new Date().toISOString();
  const newThread: ChatThread = {
    id: generateId(),
    projectId,
    title: title.trim() || DEFAULT_THREAD_TITLE,
    createdAt: timestamp,
    updatedAt: timestamp,
  };

  threads.push(newThread);
  await saveThreads(threads);
  await touchProject(projectId, timestamp);
  return newThread;
}

export async function createBranchedThread(
  sourceThreadId: string,
  fromMessageId: string,
  title?: string
): Promise<ChatThread> {
  const threads = await getAllThreads();

  const sourceThread = threads.find(thread => thread.id === sourceThreadId);
  if (!sourceThread) {
    throw new Error('Source chat could not be found.');
  }

  const sourceMessages = (await getThreadMessages(sourceThreadId))
    .sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime());
  const cutoffIndex = sourceMessages.findIndex(message => message.id === fromMessageId);

  if (cutoffIndex === -1) {
    throw new Error('Branch point could not be found in this chat.');
  }

  const timestamp = new Date().toISOString();
  const newThread: ChatThread = {
    id: generateId(),
    projectId: sourceThread.projectId,
    title: title?.trim() || getDefaultBranchTitle(sourceThread, threads),
    parentThreadId: sourceThreadId,
    branchFromMessageId: fromMessageId,
    createdAt: timestamp,
    updatedAt: timestamp,
  };

  const copiedMessages = sourceMessages
    .slice(0, cutoffIndex + 1)
    .map((message) => ({
      ...message,
      id: generateId(),
      threadId: newThread.id,
    }));

  await saveThreads([...threads, newThread]);
  await saveMessagesForThread(newThread.id, copiedMessages);
  await touchProject(sourceThread.projectId, timestamp);

  return newThread;
}

export async function updateThread(id: string, updates: Partial<ChatThread>): Promise<void> {
  const threads = await getAllThreads();
  const index = threads.findIndex(thread => thread.id === id);
  if (index === -1) return;

  const updatedAt = new Date().toISOString();
  threads[index] = {
    ...threads[index],
    ...updates,
    title: (updates.title ?? threads[index].title).trim() || DEFAULT_THREAD_TITLE,
    updatedAt,
  };

  await saveThreads(threads);
  await touchProject(threads[index].projectId, updatedAt);
}

export async function deleteThread(id: string): Promise<void> {
  const threads = await getRawThreads();
  const thread = threads.find(item => item.id === id);
  if (!thread) return;

  await saveThreads(threads.filter(item => item.id !== id));
  await saveMessagesForThread(id, []);
  await touchProject(thread.projectId);
}

// Message operations
export async function getAllMessages(): Promise<Message[]> {
  await migrateLegacyMessagesToThreads();
  return getRawMessages();
}

export async function saveMessages(messages: Message[]): Promise<void> {
  const groupedMessages = new Map<string, Message[]>();

  for (const message of messages) {
    if (!message.threadId) continue;
    const threadMessages = groupedMessages.get(message.threadId) || [];
    threadMessages.push(message);
    groupedMessages.set(message.threadId, threadMessages);
  }

  const nextThreadIds = Array.from(groupedMessages.keys());
  const previousThreadIds = await getKnownMessageThreadIds();
  const staleThreadIds = previousThreadIds.filter(threadId => !groupedMessages.has(threadId));

  await AsyncStorage.multiSet(
    nextThreadIds.map((threadId) => [
      getThreadMessagesStorageKey(threadId),
      JSON.stringify(groupedMessages.get(threadId)),
    ])
  );

  if (staleThreadIds.length > 0) {
    await AsyncStorage.multiRemove(staleThreadIds.map(getThreadMessagesStorageKey));
  }

  await saveStoredMessageThreadIds(nextThreadIds);
}

export async function getMessages(projectId: string, threadId?: string): Promise<Message[]> {
  if (threadId) {
    const threadMessages = await getRawMessagesForThread(threadId);
    if (threadMessages) {
      return threadMessages
        .filter(message => message.projectId === projectId)
        .sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime());
    }
  }

  const allMessages = await getAllMessages();
  return allMessages
    .filter(m => m.projectId === projectId && (!threadId || m.threadId === threadId))
    .sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime());
}

export async function addMessage(message: Omit<Message, 'id' | 'createdAt'>): Promise<Message> {
  const newMessage: Message = {
    ...message,
    id: generateId(),
    createdAt: new Date().toISOString(),
  };
  const threadMessages = await getThreadMessages(message.threadId);
  await saveMessagesForThread(message.threadId, [...threadMessages, newMessage]);
  await maybeAutoTitleThread(message.threadId, message.role, message.content, threadMessages.length);
  const threadUpdates: Partial<ChatThread> = {};
  if (message.role === 'assistant') {
    if (message.modelId !== undefined) threadUpdates.lastMessageModelId = message.modelId;
    if (message.cost !== undefined) threadUpdates.lastMessageCost = message.cost;
  }
  await updateThread(message.threadId, threadUpdates);
  await touchProject(message.projectId, newMessage.createdAt);
  return newMessage;
}

export async function updateMessage(id: string, updates: Partial<Message>): Promise<void> {
  const allMessages = await getAllMessages();
  const index = allMessages.findIndex(message => message.id === id);
  if (index === -1) return;

  const currentMessage = allMessages[index];
  allMessages[index] = {
    ...currentMessage,
    ...updates,
    id: currentMessage.id,
    projectId: currentMessage.projectId,
    threadId: currentMessage.threadId,
    createdAt: currentMessage.createdAt,
  };

  await saveMessages(allMessages);
  await updateThread(currentMessage.threadId, {
    contextSummary: undefined,
    contextSummaryMessageCount: undefined,
  });
  await touchProject(currentMessage.projectId);
}

export async function truncateThreadMessages(threadId: string, fromMessageId: string, inclusive = true): Promise<void> {
  const threadMessages = await getThreadMessages(threadId);
  const cutoffIndex = threadMessages.findIndex(message => message.id === fromMessageId);
  if (cutoffIndex === -1) return;

  const keptMessages = threadMessages.slice(0, inclusive ? cutoffIndex : cutoffIndex + 1);
  await saveMessagesForThread(threadId, keptMessages);

  const threads = await getAllThreads();
  const thread = threads.find(item => item.id === threadId);
  await updateThread(threadId, {
    contextSummary: undefined,
    contextSummaryMessageCount: undefined,
  });
  if (thread) {
    await touchProject(thread.projectId);
  }
}

export async function clearProjectMessages(projectId: string): Promise<void> {
  const allMessages = await getAllMessages();
  await saveMessages(allMessages.filter(m => m.projectId !== projectId));

  const threads = await getAllThreads();
  await saveThreads(
    threads.map(thread => thread.projectId === projectId
      ? {
          ...thread,
          contextSummary: undefined,
          contextSummaryMessageCount: undefined,
        }
      : thread)
  );
  await touchProject(projectId);
}

export async function getThreadMessages(threadId: string): Promise<Message[]> {
  const threadMessages = await getRawMessagesForThread(threadId);
  if (threadMessages) {
    return threadMessages
      .slice()
      .sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime());
  }

  const allMessages = await getAllMessages();
  return allMessages
    .filter(message => message.threadId === threadId)
    .sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime());
}

export async function deleteMessage(id: string): Promise<void> {
  const allMessages = await getAllMessages();
  const message = allMessages.find(m => m.id === id);
  if (!message) return;

  await saveMessages(allMessages.filter(m => m.id !== id));
  await updateThread(message.threadId, {
    contextSummary: undefined,
    contextSummaryMessageCount: undefined,
  });
  await touchProject(message.projectId);
}

export async function clearThreadMessages(threadId: string): Promise<void> {
  const threads = await getAllThreads();
  const thread = threads.find(item => item.id === threadId);
  await saveMessagesForThread(threadId, []);
  if (thread) {
    await updateThread(threadId, {
      contextSummary: undefined,
      contextSummaryMessageCount: undefined,
    });
  }
}

// Memory operations
export async function getAllMemories(): Promise<MemoryEntry[]> {
  try {
    const data = await AsyncStorage.getItem(KEYS.MEMORIES);
    return parseStoredCollection(data, ['memories', 'items']) as MemoryEntry[];
  } catch (error) {
    console.error('Error loading memories:', error);
    return [];
  }
}

export async function saveMemories(memories: MemoryEntry[]): Promise<void> {
  await AsyncStorage.setItem(KEYS.MEMORIES, JSON.stringify(memories));
}

export async function getProjectMemories(projectId: string): Promise<MemoryEntry[]> {
  const memories = await getAllMemories();
  return memories
    .filter(m => m.projectId === projectId && m.enabled)
    .sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime());
}

export async function createMemory(projectId: string, title: string, content: string): Promise<MemoryEntry> {
  const memories = await getAllMemories();
  const newMemory: MemoryEntry = {
    id: generateId(),
    projectId,
    title,
    content,
    enabled: true,
    pinned: false,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
  memories.push(newMemory);
  await saveMemories(memories);
  return newMemory;
}

export async function updateMemory(id: string, updates: Partial<MemoryEntry>): Promise<void> {
  const memories = await getAllMemories();
  const index = memories.findIndex(m => m.id === id);
  if (index !== -1) {
    memories[index] = { ...memories[index], ...updates, updatedAt: new Date().toISOString() };
    await saveMemories(memories);
  }
}

export async function deleteMemory(id: string): Promise<void> {
  const memories = await getAllMemories();
  await saveMemories(memories.filter(m => m.id !== id));
}

// Settings operations
export async function getSettings(): Promise<Settings> {
  const defaultSettings: Settings = {
    openRouterApiKey: '',
    selectedModel: 'openai/gpt-4o-mini',
    maxOutputTokens: DEFAULT_MAX_OUTPUT_TOKENS,
    temperature: DEFAULT_TEMPERATURE,
    theme: 'system',
  };

  try {
    const data = await AsyncStorage.getItem(KEYS.SETTINGS);
    return data ? normalizeStoredSettings(parseStoredJson(data)) : defaultSettings;
  } catch (error) {
    console.error('Error loading settings:', error);
  }
  return defaultSettings;
}

export async function saveSettings(settings: Partial<Settings>): Promise<void> {
  const currentSettings = await getSettings();
  await AsyncStorage.setItem(KEYS.SETTINGS, JSON.stringify({ ...currentSettings, ...settings }));
}

// API Usage tracking
export async function getApiUsage(): Promise<ApiUsage[]> {
  try {
    const data = await AsyncStorage.getItem(API_USAGE_KEY);
    const parsed = data ? JSON.parse(data) : [];
    if (!Array.isArray(parsed)) return [];
    return parsed
      .map(normalizeStoredApiUsage)
      .filter((entry): entry is ApiUsage => entry !== null);
  } catch {
    return [];
  }
}

export async function recordApiUsage(usage: ApiUsage): Promise<void> {
  const history = await getApiUsage();
  history.push({ ...usage });
  // Keep only last 100 entries
  if (history.length > 100) {
    history.splice(0, history.length - 100);
  }
  await AsyncStorage.setItem(API_USAGE_KEY, JSON.stringify(history));
}

// Project File operations
export async function getAllFiles(): Promise<ProjectFile[]> {
  try {
    const data = await AsyncStorage.getItem(KEYS.PROJECT_FILES);
    return parseStoredCollection(data, ['files', 'items']) as ProjectFile[];
  } catch (error) {
    console.error('Error loading project files:', error);
    return [];
  }
}

export async function saveFiles(files: ProjectFile[]): Promise<void> {
  await AsyncStorage.setItem(KEYS.PROJECT_FILES, JSON.stringify(files));
}

export async function getProjectFiles(projectId: string): Promise<ProjectFile[]> {
  const files = await getAllFiles();
  return files.filter(f => f.projectId === projectId);
}

export async function createProjectFile(
  projectId: string,
  name: string,
  mimeType: string,
  size: number,
  content: string
): Promise<ProjectFile> {
  const files = await getAllFiles();
  const newFile: ProjectFile = {
    id: generateId(),
    projectId,
    name,
    mimeType,
    size,
    content,
    enabled: true,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
  files.push(newFile);
  await saveFiles(files);
  return newFile;
}

export async function updateProjectFile(id: string, updates: Partial<ProjectFile>): Promise<void> {
  const files = await getAllFiles();
  const index = files.findIndex(f => f.id === id);
  if (index !== -1) {
    files[index] = { ...files[index], ...updates, updatedAt: new Date().toISOString() };
    await saveFiles(files);
  }
}

export async function deleteProjectFile(id: string): Promise<void> {
  const files = await getAllFiles();
  await saveFiles(files.filter(f => f.id !== id));
  await deleteFileChunks(id);
}

// Project File Chunk operations
export async function getAllFileChunks(): Promise<ProjectFileChunk[]> {
  try {
    const data = await AsyncStorage.getItem(KEYS.PROJECT_FILE_CHUNKS);
    return parseStoredCollection(data, ['chunks', 'items']) as ProjectFileChunk[];
  } catch (error) {
    console.error('Error loading file chunks:', error);
    return [];
  }
}

export async function saveFileChunks(chunks: ProjectFileChunk[]): Promise<void> {
  await AsyncStorage.setItem(KEYS.PROJECT_FILE_CHUNKS, JSON.stringify(chunks));
}

export async function getFileChunks(fileId: string): Promise<ProjectFileChunk[]> {
  const chunks = await getAllFileChunks();
  return chunks.filter(c => c.fileId === fileId).sort((a, b) => a.index - b.index);
}

export async function getProjectFileChunks(projectId: string): Promise<ProjectFileChunk[]> {
  const chunks = await getAllFileChunks();
  return chunks.filter(c => c.projectId === projectId).sort((a, b) => a.index - b.index);
}

export async function createFileChunks(
  projectId: string,
  fileId: string,
  rawChunks: Array<{ title?: string; content: string; summary?: string; keywords?: string[] }>
): Promise<ProjectFileChunk[]> {
  const all = await getAllFileChunks();
  const now = new Date().toISOString();
  const newChunks: ProjectFileChunk[] = rawChunks.map((c, index) => ({
    id: generateId(),
    projectId,
    fileId,
    index,
    title: c.title,
    content: c.content,
    summary: c.summary,
    keywords: c.keywords,
    enabled: true,
    createdAt: now,
    updatedAt: now,
  }));
  await saveFileChunks([...all, ...newChunks]);
  return newChunks;
}

export async function updateFileChunk(id: string, updates: Partial<ProjectFileChunk>): Promise<void> {
  const chunks = await getAllFileChunks();
  const index = chunks.findIndex(c => c.id === id);
  if (index !== -1) {
    chunks[index] = { ...chunks[index], ...updates, updatedAt: new Date().toISOString() };
    await saveFileChunks(chunks);
  }
}

export async function deleteFileChunks(fileId: string): Promise<void> {
  const chunks = await getAllFileChunks();
  await saveFileChunks(chunks.filter(c => c.fileId !== fileId));
}

function buildAppBackupSummary(snapshot: AppBackupSnapshot): AppBackupSummary {
  return {
    generatedAt: snapshot.meta.exportedAt,
    projectCount: snapshot.projects.length,
    threadCount: snapshot.threads.length,
    messageCount: snapshot.messages.length,
    memoryCount: snapshot.memories.length,
    fileCount: snapshot.files.length,
    fileChunkCount: snapshot.fileChunks.length,
    apiUsageCount: snapshot.apiUsage.length,
    includesApiKey: !!snapshot.settings.openRouterApiKey,
  };
}

function buildAppBackupFileName(exportedAt: string): string {
  const timestamp = exportedAt.replace(/[:.]/g, '-');
  return `creative-writing-assistant-backup-${timestamp}.json`;
}

async function clearAppStorage(): Promise<void> {
  const allKeys = await AsyncStorage.getAllKeys();
  const appKeys = allKeys.filter(
    key => key === API_USAGE_KEY || key.startsWith(APP_STORAGE_KEY_PREFIX)
  );

  if (appKeys.length > 0) {
    await AsyncStorage.multiRemove(appKeys);
  }
}

function normalizeBackupSnapshot(raw: unknown): AppBackupSnapshot {
  if (!isRecord(raw)) {
    throw new Error('This backup file is not valid JSON object data.');
  }

  const rawMeta = isRecord(raw.meta) ? raw.meta : {};
  const version = readNumber(rawMeta.version, raw.version) ?? APP_BACKUP_VERSION;

  if (version > APP_BACKUP_VERSION) {
    throw new Error(`This backup was created with a newer format (v${version}) and cannot be restored here yet.`);
  }

  const projects = dedupeById(
    (Array.isArray(raw.projects) ? raw.projects : [])
      .map(normalizeStoredProject)
      .filter((project): project is Project => project !== null)
  );
  const projectIds = new Set(projects.map(project => project.id));

  const threads = dedupeById(
    (Array.isArray(raw.threads) ? raw.threads : [])
      .map(normalizeStoredThread)
      .filter((thread): thread is ChatThread => thread !== null && projectIds.has(thread.projectId))
  );
  const threadProjectMap = new Map(threads.map(thread => [thread.id, thread.projectId]));
  const threadIds = new Set(threads.map(thread => thread.id));

  const messages = dedupeMessages(
    (Array.isArray(raw.messages) ? raw.messages : [])
      .map(message => normalizeStoredMessage(message, threadProjectMap))
      .filter((message): message is Message => (
        message !== null &&
        message.threadId.length > 0 &&
        threadIds.has(message.threadId) &&
        threadProjectMap.get(message.threadId) === message.projectId
      ))
  ).sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime());

  const memories = dedupeById(
    (Array.isArray(raw.memories) ? raw.memories : [])
      .map(normalizeStoredMemory)
      .filter((memory): memory is MemoryEntry => memory !== null && projectIds.has(memory.projectId))
  );

  const files = dedupeById(
    (Array.isArray(raw.files) ? raw.files : [])
      .map(normalizeStoredProjectFile)
      .filter((file): file is ProjectFile => file !== null && projectIds.has(file.projectId))
  );
  const filesById = new Map(files.map(file => [file.id, file]));

  const fileChunks = dedupeById(
    (Array.isArray(raw.fileChunks) ? raw.fileChunks : [])
      .map(normalizeStoredProjectFileChunk)
      .filter((chunk): chunk is ProjectFileChunk => {
        if (!chunk) return false;
        const file = filesById.get(chunk.fileId);
        return !!file && file.projectId === chunk.projectId;
      })
  ).sort((a, b) => a.index - b.index);

  const settings = normalizeStoredSettings(raw.settings);
  const apiUsage = (Array.isArray(raw.apiUsage) ? raw.apiUsage : [])
    .map(normalizeStoredApiUsage)
    .filter((entry): entry is ApiUsage => entry !== null);

  const exportedAt = readDate(rawMeta.exportedAt, raw.exportedAt) || new Date().toISOString();

  return {
    meta: {
      version,
      app: readString(rawMeta.app) || 'creative-writing-assistant',
      exportedAt,
    },
    projects,
    threads,
    messages,
    memories,
    files,
    fileChunks,
    settings,
    apiUsage,
  };
}

export async function createAppBackup(): Promise<{
  fileName: string;
  json: string;
  snapshot: AppBackupSnapshot;
  summary: AppBackupSummary;
}> {
  await migrateLegacyMessagesToThreads();

  const [projects, threads, messages, memories, files, fileChunks, settings, apiUsage] = await Promise.all([
    getProjects(),
    getRawThreads(),
    getRawMessages(),
    getAllMemories(),
    getAllFiles(),
    getAllFileChunks(),
    getSettings(),
    getApiUsage(),
  ]);

  const snapshot: AppBackupSnapshot = {
    meta: {
      version: APP_BACKUP_VERSION,
      app: 'creative-writing-assistant',
      exportedAt: new Date().toISOString(),
    },
    projects,
    threads,
    messages,
    memories,
    files,
    fileChunks,
    settings,
    apiUsage,
  };

  return {
    fileName: buildAppBackupFileName(snapshot.meta.exportedAt),
    json: JSON.stringify(snapshot, null, 2),
    summary: buildAppBackupSummary(snapshot),
    snapshot,
  };
}

export function inspectAppBackup(json: string): {
  snapshot: AppBackupSnapshot;
  summary: AppBackupSummary;
} {
  let parsed: unknown;

  try {
    parsed = JSON.parse(json);
  } catch {
    throw new Error('This backup file could not be parsed as JSON.');
  }

  const snapshot = normalizeBackupSnapshot(parsed);
  return {
    summary: buildAppBackupSummary(snapshot),
    snapshot,
  };
}

export async function restoreAppBackup(json: string): Promise<{
  snapshot: AppBackupSnapshot;
  summary: AppBackupSummary;
}> {
  const { snapshot, summary } = inspectAppBackup(json);

  await clearAppStorage();

  await saveProjects(snapshot.projects);
  await saveThreads(snapshot.threads);
  if (snapshot.messages.length > 0) {
    await saveMessages(snapshot.messages);
  } else {
    await saveStoredMessageThreadIds([]);
  }
  await saveMemories(snapshot.memories);
  await saveFiles(snapshot.files);
  await saveFileChunks(snapshot.fileChunks);
  await AsyncStorage.setItem(KEYS.SETTINGS, JSON.stringify(snapshot.settings));
  await AsyncStorage.setItem(API_USAGE_KEY, JSON.stringify(snapshot.apiUsage));

  return {
    snapshot,
    summary,
  };
}

function formatExportRole(role: Message['role']): string {
  switch (role) {
    case 'user':
      return 'You';
    case 'assistant':
      return 'Assistant';
    default:
      return 'System';
  }
}

export async function getStorageDiagnostics(): Promise<{
  report: StorageDiagnosticsReport;
  summaryText: string;
  exportText: string;
}> {
  const generatedAt = new Date().toISOString();
  const allKeys = await AsyncStorage.getAllKeys();
  const relevantKeys = allKeys.filter(
    key =>
      key.startsWith('cw_') ||
      key.startsWith('expo-') ||
      key.includes('message')
  ).sort();
  const relevantKeySizes = await Promise.all(
    relevantKeys.map(async key => {
      try {
        const value = await AsyncStorage.getItem(key);
        return { key, serializedLength: value?.length || 0 };
      } catch (error) {
        console.error(`Error measuring storage key ${key}:`, error);
        return { key, serializedLength: -1 };
      }
    })
  );
  const totalRelevantSerializedLength = relevantKeySizes.reduce(
    (total, entry) => total + Math.max(0, entry.serializedLength),
    0
  );

  const [projects, threads, indexedThreadIds, legacyMessagesRaw] = await Promise.all([
    getProjects(),
    getRawThreads(),
    getStoredMessageThreadIds(),
    AsyncStorage.getItem(KEYS.MESSAGES),
  ]);

  const shardThreadIds = allKeys
    .filter(key => key.startsWith('cw_messages_thread_'))
    .map(key => key.slice('cw_messages_thread_'.length))
    .filter(threadId => threadId.trim().length > 0)
    .sort();

  const threadProjectMap = new Map(threads.map(thread => [thread.id, thread.projectId]));
  const [legacyMessages, deepLegacyMessages, shardEntries] = await Promise.all([
    getRawMessagesFromLegacyStorage(),
    getDeepLegacyMessages(legacyMessagesRaw, threadProjectMap),
    shardThreadIds.length > 0
      ? AsyncStorage.multiGet(shardThreadIds.map(getThreadMessagesStorageKey))
      : Promise.resolve([] as [string, string | null][]),
  ]);
  const shardMessages = shardEntries.flatMap(([, data]) => parseStoredCollection(data, ['messages', 'items']))
    .map(message => normalizeStoredMessage(message, threadProjectMap))
    .filter((message): message is Message => message !== null);

  let legacyTopLevelKind: StorageDiagnosticsReport['legacyMessages']['topLevelKind'] = 'missing';
  let legacyTopLevelArrayLength: number | undefined;
  let legacyTopLevelKeys: string[] | undefined;
  let legacyNestedArraySamples: Array<{ path: string; length: number; sampleKeys: string[] }> = [];

  if (legacyMessagesRaw) {
    try {
      const parsedLegacy = parseStoredJson(legacyMessagesRaw);
      if (Array.isArray(parsedLegacy)) {
        legacyTopLevelKind = 'array';
        legacyTopLevelArrayLength = parsedLegacy.length;
      } else if (isRecord(parsedLegacy)) {
        legacyTopLevelKind = 'object';
        legacyTopLevelKeys = Object.keys(parsedLegacy).slice(0, 20);
      } else if (parsedLegacy === null) {
        legacyTopLevelKind = 'missing';
      } else {
        legacyTopLevelKind = 'primitive';
      }

      legacyNestedArraySamples = summarizeNestedArrays(parsedLegacy);
    } catch {
      legacyTopLevelKind = 'invalid';
    }
  }

  const messageCountByThreadId = new Map<string, number>();
  for (const message of shardMessages) {
    messageCountByThreadId.set(message.threadId, (messageCountByThreadId.get(message.threadId) || 0) + 1);
  }

  const threadBreakdown = threads.map(thread => ({
    threadId: thread.id,
    projectId: thread.projectId,
    title: thread.title,
    messageCount: messageCountByThreadId.get(thread.id) || 0,
    shardPresent: shardThreadIds.includes(thread.id),
  }));

  const threadsWithoutMessages = threadBreakdown
    .filter(thread => thread.messageCount === 0)
    .map(thread => thread.threadId);
  const shardThreadIdsWithoutThreadRecord = shardThreadIds.filter(threadId => !threadProjectMap.has(threadId));
  const unindexedShardThreadIds = shardThreadIds.filter(threadId => !indexedThreadIds.includes(threadId));
  const indexedThreadIdsWithoutShard = indexedThreadIds.filter(threadId => !shardThreadIds.includes(threadId));
  const legacyThreadIdsWithoutThreadRecord = Array.from(
    new Set(
      legacyMessages
        .map(message => message.threadId)
        .filter(threadId => !!threadId && !threadProjectMap.has(threadId))
    )
  );

  const likelyIssues: string[] = [];
  if (legacyMessagesRaw && legacyMessagesRaw.length > 250000 && shardThreadIds.length === 0) {
    likelyIssues.push('Large legacy cw_messages blob detected with no thread shards yet. This is a strong candidate for device-specific AsyncStorage read failures.');
  }
  if (threads.length > 0 && threadsWithoutMessages.length === threads.length) {
    likelyIssues.push('All stored thread records currently resolve to zero sharded messages on this device.');
  }
  if (legacyMessages.length > 0 && shardMessages.length === 0) {
    likelyIssues.push('Legacy messages are still present, but no migrated thread shards were detected.');
  }
  if (shardThreadIdsWithoutThreadRecord.length > 0) {
    likelyIssues.push('Some message shard keys exist without matching thread records.');
  }
  if (unindexedShardThreadIds.length > 0) {
    likelyIssues.push('Some message shard keys are missing from the shard index. The app may ignore those chats until the index is repaired.');
  }
  if (indexedThreadIdsWithoutShard.length > 0) {
    likelyIssues.push('The shard index references thread ids that do not currently have shard keys.');
  }
  if (legacyThreadIdsWithoutThreadRecord.length > 0) {
    likelyIssues.push('Legacy messages reference deleted or missing thread records.');
  }
  if (totalRelevantSerializedLength > 5_000_000) {
    likelyIssues.push('Stored app data is close to or above AsyncStorage Android\'s default 6 MB database limit. Large imported files and message history should be moved out of AsyncStorage or the native limit should be increased.');
  }

  const report: StorageDiagnosticsReport = {
    generatedAt,
    keyStats: {
      allKeyCount: allKeys.length,
      relevantKeys,
      relevantKeySizes,
      totalRelevantSerializedLength,
    },
    projects: {
      count: projects.length,
      ids: projects.map(project => project.id),
    },
    threads: {
      count: threads.length,
      ids: threads.map(thread => thread.id),
    },
    legacyMessages: {
      keyPresent: legacyMessagesRaw !== null,
      serializedLength: legacyMessagesRaw?.length || 0,
      normalizedMessageCount: legacyMessages.length,
      topLevelKind: legacyTopLevelKind,
      topLevelArrayLength: legacyTopLevelArrayLength,
      topLevelKeys: legacyTopLevelKeys,
      deepExtractedMessageCount: deepLegacyMessages.length,
      nestedArraySamples: legacyNestedArraySamples,
    },
    shardedMessages: {
      indexedThreadIds,
      shardThreadIds,
      shardCount: shardThreadIds.length,
      normalizedMessageCount: shardMessages.length,
      totalSerializedLength: shardEntries.reduce((total, [, value]) => total + (value?.length || 0), 0),
    },
    threadBreakdown,
    mismatches: {
      threadsWithoutMessages,
      shardThreadIdsWithoutThreadRecord,
      unindexedShardThreadIds,
      indexedThreadIdsWithoutShard,
      legacyThreadIdsWithoutThreadRecord,
    },
    likelyIssues,
  };

  const summaryLines = [
    `Generated: ${generatedAt}`,
    `Relevant serialized storage: ${totalRelevantSerializedLength} chars`,
    `Projects: ${report.projects.count}`,
    `Threads: ${report.threads.count}`,
    `Legacy cw_messages present: ${report.legacyMessages.keyPresent ? 'yes' : 'no'}`,
    `Legacy cw_messages size: ${report.legacyMessages.serializedLength} chars`,
    `Legacy normalized messages: ${report.legacyMessages.normalizedMessageCount}`,
    `Legacy deep-extracted messages: ${report.legacyMessages.deepExtractedMessageCount}`,
    `Legacy top-level kind: ${report.legacyMessages.topLevelKind}`,
    `Shard keys found: ${report.shardedMessages.shardCount}`,
    `Indexed shard thread ids: ${report.shardedMessages.indexedThreadIds.length}`,
    `Sharded normalized messages: ${report.shardedMessages.normalizedMessageCount}`,
    `Threads without messages: ${report.mismatches.threadsWithoutMessages.length}`,
    `Shard ids without thread record: ${report.mismatches.shardThreadIdsWithoutThreadRecord.length}`,
    `Unindexed shard ids: ${report.mismatches.unindexedShardThreadIds.length}`,
    `Index ids without shard: ${report.mismatches.indexedThreadIdsWithoutShard.length}`,
  ];

  if (likelyIssues.length > 0) {
    summaryLines.push('', 'Likely issues:');
    for (const issue of likelyIssues) {
      summaryLines.push(`- ${issue}`);
    }
  }

  const summaryText = summaryLines.join('\n');
  const exportText = `${summaryText}\n\nFull report:\n${JSON.stringify(report, null, 2)}`;

  return {
    report,
    summaryText,
    exportText,
  };
}

// Export conversation as text
export async function exportConversation(projectId: string, threadId: string): Promise<string> {
  await migrateLegacyMessagesToThreads();

  const [projects, threads, messages] = await Promise.all([
    getProjects(),
    getRawThreads(),
    getMessages(projectId, threadId),
  ]);

  const project = projects.find(item => item.id === projectId);
  const thread = threads.find(item => item.id === threadId);

  const lines = [
    `Project: ${project?.name || 'Unknown'}`,
    `Chat: ${thread?.title || DEFAULT_THREAD_TITLE}`,
    `Exported: ${new Date().toLocaleString()}`,
    '========================================',
    '',
  ];

  for (const message of messages) {
    lines.push(`### ${formatExportRole(message.role)}:`);
    lines.push(message.content);
    lines.push('');
  }

  return lines.join('\n');
}
