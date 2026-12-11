export interface ServerConnections {
  lanEnabled: boolean;
  lanAvailable: boolean;
  /** FCC_HOST names a loopback bind, so a restart cannot widen it. */
  lanPinnedByEnv: boolean;
  restartRequired: boolean;
  lanUrls: string[];
  publicUrl: string | null;
  currentOrigin: string;
}
