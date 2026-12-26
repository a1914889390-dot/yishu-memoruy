export { MemoryCore } from './core.js';
export { loadConfig, DEFAULTS, parseSimpleYaml } from './config.js';
export { classifyText, scanSecrets, scanControlled, redactControlled, maskValue, SECRET, CONTROLLED, PUBLIC } from './scanner.js';
export { scoreCandidate, routeFor } from './gate.js';
export { clampAffinityDelta, driftDelta, deltaFromEvidence, affinityBand } from './affinity.js';
export { readRegistry, setOrganEnabled, checkOrgan, serializeRegistry, ORGAN_KINDS, ORGAN_STATUSES, ORGAN_ACCESSES, ORGAN_PRIVACY } from './registry.js';
export { PARAM_META, PRESETS, PRESET_LABELS, PRESET_PROTECTED_PATHS, presetUpdates, validateUpdates, serializeConfig, getPath, setPath } from './configmeta.js';
export { listEvents, listFacts, listAudit, listSecretRefs, listProcedural, overview, exportFileList, estimateTokens } from './queries.js';
export { TRAITS as PERSONA_TRAITS, STYLE_NUMERIC as PERSONA_STYLE_KEYS, EVOLVABLE_KEYS as PERSONA_KEYS, SIGNAL_SOURCES as PERSONA_SIGNAL_SOURCES, defaultPersonality, loadPersonality, addSignal as addPersonaSignal, signalWeight as personaSignalWeight, computeSettle as computePersonaSettle, applySettle as applyPersonaSettle, facetFor, compilePersonaPrompt, adjustTrait as adjustPersonaTrait, restoreTo as restorePersonality, personaOverview, personaHistory } from './persona.js';
export { getMood, moodSignal, applyAffectToMood, compileMoodLine, moodHistory, quadrantOf, addBelief, listBeliefs, setBeliefStatus, settleWorldview, compileWorldviewSummary, worldviewView, influenceView, CORE_TOPICS } from './state.js';
export { deriveChannelAffect, CHANNEL_AFFECT_BASE, CHANNEL_AFFECT_DAILY_CAP } from './affect.js';
export { emptyTom, getTom, addTomEntry, setTomBeliefAboutOwner, removeTomEntry, listGroups, upsertGroup, removeGroup, trustOf, adjustTrust, setSealed, listSealed, TOM_KINDS, SEAL_KINDS } from './social.js';
export { addLoop, closeLoop, listLoops, loopTension, addProspective, deriveProsAnchor, cancelProspective, archiveExpiredProspective, listProspective, prospectiveShadowEval, prospectiveShadowState, listIntentions, setIntentionStatus, computeDrives, driveTick, driveView, recordGap, loadLearning, listCandidates, ingestLearned, promoteCandidate, settleLearning, examResult, learnQueryText, GAP_SOURCES, SOURCE_TIERS } from './drive.js';
export { decayChannels, computeInterf, decayNightlyRecompute, readForgetShadow, eventEmo, eventCons } from './decay.js';
export { applyAffinityLawEvent, lawDeltaFor, evaluateTemper, noteApology, temperView, temperStatus, deriveTier, negativeCapLeft, noteNegativeUsed } from './n7.js';
export { getAttention, setFocus, pushFocus, popFocus, setBusy, focusLog, fastEval, recordIntuitionOutcome, intuitionStats, metacogHealth, recordLesson, listLessons, relevantLessons, listSimulations, runDreams, updateNarrative, readNarrative, narrativeVersions, listIdeas, runIdeation, setIdeaStarred, deleteIdea, innerView } from './meta.js';
export { PRIORITY_LEVELS, SECURITY_EVENT_TYPES, DEFAULT_MAX_PRIORITY, rankOf, levelOfRank, isSecurityType, resolveEventPriority, effectiveRank, orderByPriority, createEventBus } from './bus.js';
export { acquireFileLock, releaseFileLock, withFileLock, sleepMsSync } from './util.js'; // 批4 / A1 跨进程文件锁原语
