import { Directories } from "nsh-directories";

/** The platform's Downloads directory, when it names one. */
export async function namedDownloadDir(): Promise<string | null | undefined> {
  try {
    if (await Directories.available())
      return (await Directories.userDirs())?.downloadDir;
  } catch {
    // Not granted or not readable.
  }
  return undefined;
}
