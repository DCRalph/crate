import { Directory, Paths } from "expo-file-system";

/** A folder name for a server, from its id. Not a secret, only something safe to name a folder with. */
export const folderOf = (serverId: string) => {
  let hash = 5381;
  for (const char of serverId) hash = ((hash << 5) + hash + char.charCodeAt(0)) >>> 0;
  return hash.toString(16);
};

/** Where what is downloaded is on the phone: a folder for each server, with each track's files in it named by its id. */
export const sealedDirectory = () => new Directory(Paths.document, "sealed");
export const shelfDirectory = (serverId: string) => new Directory(sealedDirectory(), folderOf(serverId));
