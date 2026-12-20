export interface IntegrationEnv extends Env {
  MINDCASE_API_KEY?: string;
  MONID_API_KEY?: string;
  TREG_TOKEN?: string;
  TREG_ORG?: string;
  GMAIL_CLIENT_ID?: string;
  GMAIL_CLIENT_SECRET?: string;
  GMAIL_DRAFT_REFRESH_TOKEN?: string;
  GMAIL_READ_REFRESH_TOKEN?: string;
  GMAIL_SEND_REFRESH_TOKEN?: string;
  JOB_OUTREACH_LOOKUP_ENABLED?: string;
  JOB_OUTREACH_DISPATCH_ENABLED?: string;
  GMAIL_FROM_EMAIL?: string;
  RUNNER_TOKEN?: string;
  OPENAI_API_KEY?: string;
  OPERATOR_ORIGIN?: string;
  SHARE_ORIGIN?: string;
  ACCESS_TEAM_DOMAIN?: string;
  ACCESS_AUD?: string;
}
