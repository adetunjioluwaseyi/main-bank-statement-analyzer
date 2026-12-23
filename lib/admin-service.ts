import {
  collection,
  doc,
  getDocs,
  setDoc,
  updateDoc,
  deleteDoc,
  query,
  where,
  orderBy,
  limit,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from './firebase';
import { UserProfile } from '@/context/auth-context';

export interface UploadRecord {
  id: string;
  userId: string;
  userEmail: string;
  userName?: string;
  fileName: string;
  fileSize: number;
  rowCount: number;
  openingBalance: number;
  closingBalance: number;
  netCashFlow: number;
  totalInflow: number;
  totalOutflow: number;
  healthScore: number;
  uploadedAt: string;
}

export interface ProvisionUserInput {
  username: string;
  email: string;
  displayName: string;
  role: 'user' | 'admin';
  creditScore: number;
}

export interface AdminDailyActivity {
  date: string;
  successful: number;
  failed: number;
  transactions: number;
}

export interface AdminAuditEntry {
  id: string;
  action: string;
  entityType: string;
  entityId: string | null;
  details: Record<string, unknown> | string | null;
  createdAt: string;
  actorName: string;
  actorEmail: string;
}

async function requestAdminUsers<T>(
  path: string,
  method: 'GET' | 'POST' | 'PATCH' | 'DELETE',
  body?: unknown
): Promise<T> {
  const response = await fetch(path, {
    method,
    cache: 'no-store',
    headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const result = (await response.json()) as { message?: string } & T;
  if (!response.ok) {
    throw new Error(result.message || 'The administrator request failed.');
  }
  return result;
}

/**
 * Record a parsed statement analysis into Firestore
 */
export async function recordStatementUpload(params: {
  userId: string;
  userEmail: string;
  userName?: string;
  fileName: string;
  fileSize: number;
  rowCount: number;
  openingBalance: number;
  closingBalance: number;
  netCashFlow: number;
  totalInflow: number;
  totalOutflow: number;
  healthScore: number;
  currentUploadCount?: number;
}): Promise<string> {
  const uploadId = `upl_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
  const uploadRef = doc(db, 'uploads', uploadId);
  const path = `uploads/${uploadId}`;

  const record: Omit<UploadRecord, 'id'> = {
    userId: params.userId,
    userEmail: params.userEmail,
    userName: params.userName || params.userEmail.split('@')[0],
    fileName: params.fileName,
    fileSize: params.fileSize,
    rowCount: params.rowCount,
    openingBalance: params.openingBalance,
    closingBalance: params.closingBalance,
    netCashFlow: params.netCashFlow,
    totalInflow: params.totalInflow,
    totalOutflow: params.totalOutflow,
    healthScore: params.healthScore,
    uploadedAt: new Date().toISOString(),
  };

  try {
    await setDoc(uploadRef, record);

    // Update user's uploadedFilesCount
    const userRef = doc(db, 'users', params.userId);
    try {
      await updateDoc(userRef, {
        uploadedFilesCount: (params.currentUploadCount || 0) + 1,
        lastActiveAt: new Date().toISOString(),
      });
    } catch {
      // User update is secondary
    }

    return uploadId;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

/**
 * Admin: Fetch all registered users
 */
export async function fetchAllUsers(): Promise<UserProfile[]> {
  return requestAdminUsers<UserProfile[]>('/api/admin/users', 'GET');
}

export async function createProvisionedUser(input: ProvisionUserInput): Promise<UserProfile> {
  return requestAdminUsers<UserProfile>('/api/admin/users', 'POST', input);
}

export async function fetchAdminActivity(): Promise<AdminDailyActivity[]> {
  return requestAdminUsers<AdminDailyActivity[]>('/api/admin/activity', 'GET');
}

export async function fetchAdminAudit(): Promise<AdminAuditEntry[]> {
  return requestAdminUsers<AdminAuditEntry[]>('/api/admin/audit', 'GET');
}

/**
 * Admin: Fetch all bank statement uploads across platform
 */
export async function fetchAllUploads(): Promise<UploadRecord[]> {
  return requestAdminUsers<UploadRecord[]>('/api/admin/reports', 'GET');
}

/**
 * User: Fetch own uploads
 */
export async function fetchUserUploads(userId: string): Promise<UploadRecord[]> {
  const path = 'uploads';
  try {
    const q = query(collection(db, path), where('userId', '==', userId), limit(50));
    const snap = await getDocs(q);
    const records: UploadRecord[] = [];
    snap.forEach((docSnap) => {
      records.push({ id: docSnap.id, ...docSnap.data() } as UploadRecord);
    });
    records.sort((a, b) => new Date(b.uploadedAt || 0).getTime() - new Date(a.uploadedAt || 0).getTime());
    return records;
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

/**
 * Admin: Suspend or Unsuspend a user
 */
export async function toggleUserSuspension(userId: string, newStatus: 'active' | 'suspended'): Promise<void> {
  await requestAdminUsers(`/api/admin/users/${encodeURIComponent(userId)}`, 'PATCH', {
    status: newStatus,
  });
}

/**
 * Admin: Change a user's role (user <-> admin)
 */
export async function updateUserRole(userId: string, newRole: 'user' | 'admin'): Promise<void> {
  await requestAdminUsers(`/api/admin/users/${encodeURIComponent(userId)}`, 'PATCH', {
    role: newRole,
  });
}

export async function updateUserCreditScore(userId: string, creditScore: number): Promise<void> {
  await requestAdminUsers(`/api/admin/users/${encodeURIComponent(userId)}`, 'PATCH', {
    creditScore,
  });
}

/**
 * Admin: Remove a user record
 */
export async function deleteUserRecord(userId: string): Promise<void> {
  await requestAdminUsers(`/api/admin/users/${encodeURIComponent(userId)}`, 'DELETE');
}

/**
 * Admin: Delete an upload record
 */
export async function deleteUploadRecord(uploadId: string): Promise<void> {
  await requestAdminUsers(`/api/admin/reports/${encodeURIComponent(uploadId)}`, 'DELETE');
}
