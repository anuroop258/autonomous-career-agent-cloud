export interface ResumeReview {
  score: number; skillCoverage: number | null; keywordCoverage: number | null;
  matchedSkills: string[]; missingSkills: string[]; matchedKeywords: string[]; missingKeywords: string[];
  evidence: { text: string; skills: string[]; keywords: string[] }[];
  requirementLines: string[]; suggestions: { title: string; detail: string }[];
}
export function analyzeResume(resume: string, jd: string): ResumeReview;
