export type DraftState = {
  title: string;
  summary: string;
  description: string;
  constraints: string;
  assumptions: string;
  targetUsers: string;
  environment: string;
};

export type ParsedIdea = {
  title: string;
  summary: string;
  constraints: string[];
  assumptions: string[];
  targetUsers: string[];
  environment: string[];
  risks: string[];
};
