import type { MobileQuestionDraft } from '../components/MobileQuestions';

// Screenshot fixtures start some typed cards with a draft (the input card's typed 8).
let seeded: Record<string, MobileQuestionDraft> = {};
export const setSeededQuestionDrafts = (drafts: Record<string, MobileQuestionDraft>) => { seeded = drafts; };
export const seededQuestionDrafts = () => ({ ...seeded });
