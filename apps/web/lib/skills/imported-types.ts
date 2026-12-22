export interface ImportedSkillSummary {
  id: string;
  name: string;
  description: string;
}

export interface SkillPackageSummary {
  id: string;
  name: string;
  enabled: boolean;
  skills: ImportedSkillSummary[];
}

export interface SkillImportPreview {
  name: string;
  skills: SkillPackageSummary["skills"];
  duplicates: string[];
  skippedFiles: number;
}
