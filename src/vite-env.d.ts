/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_ONLINE_SERVER_URL?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
