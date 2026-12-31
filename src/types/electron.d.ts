declare module 'electron' {
  export interface Clipboard {
    availableFormats: (type?: string) => string[];
    readText: (type?: string) => string;
    has?: (format: string, type?: string) => boolean;
  }

  export interface Shell {
    openExternal: (url: string, options?: { activate?: boolean }) => Promise<void>;
    openPath: (path: string) => Promise<string>;
  }

  export interface WebUtils {
    getPathForFile: (file: File) => string;
  }

  export const clipboard: Clipboard | undefined;
  export const shell: Shell;
  export const webUtils: WebUtils | undefined;
}
