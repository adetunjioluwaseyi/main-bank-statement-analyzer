import { getAuthenticatedUser } from "@/lib/server-session";
import { getPersistedUser } from "@/lib/mysql";

export async function getCurrentAdmin() {
  const sessionUser = await getAuthenticatedUser();
  if (!sessionUser) return null;

  const user = await getPersistedUser(sessionUser.username);
  if (!user || user.role !== "admin" || user.status !== "active") return null;
  return user;
}
