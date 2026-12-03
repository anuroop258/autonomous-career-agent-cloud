export interface CatalogueJob { id: number; job_ref?: string; source?: string; platform?: string; title: string; company: string; location: string; description: string; url: string; discovered_at: string }
export interface ResumeMatchResult { job: CatalogueJob; score: number; matchedSkills: string[]; missingSkills: string[]; matchedTerms: string[] }
export interface MatchReport { results: ResumeMatchResult[]; scanned: number; usable: number; excluded: number; resumeSkills: string[] }
export function rankJobs(resume: string, jobs: CatalogueJob[]): MatchReport;
