export interface DocsConfig {
  title: string;
  description?: string;
  repository?: string;
  color?: string;
  icon?: string | { background?: string; color?: string; border?: string };
  api?: {
    document: string;
    spec?: string;
    metadata?: string;
    consoleUrl?: string;
    swaggerUrl?: string;
    consoleLabel?: string;
  };
  deploy?: {
    project: string;
    workersAiFree?: boolean;
    comments?: { databaseName: string; databaseId: string };
    access: {
      teamDomain: string;
      audiences: string[];
      emails: string[];
    };
  };
  tabs: Array<{ title: string; dir: string; slug: string }>;
}
export declare function defineConfig(config: DocsConfig): DocsConfig;
