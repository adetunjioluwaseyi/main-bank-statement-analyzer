'use client';

import React, { useState, useEffect, useMemo, useCallback } from 'react';
import { useAuth, UserProfile } from '@/context/auth-context';
import {
  createProvisionedUser,
  fetchAdminAudit,
  fetchAdminActivity,
  fetchAllUsers,
  fetchAllUploads,
  toggleUserSuspension,
  updateUserRole,
  updateUserCreditScore,
  deleteUserRecord,
  deleteUploadRecord,
  UploadRecord,
  ProvisionUserInput,
  AdminDailyActivity,
  AdminAuditEntry,
} from '@/lib/admin-service';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import {
  Users,
  FileSpreadsheet,
  UserX,
  UserCheck,
  Trash2,
  Search,
  RefreshCw,
  Activity,
  Download,
  UserPlus,
  ClipboardList,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { toast } from 'sonner';
import * as XLSX from 'xlsx';

interface AdminDashboardProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export function AdminDashboard({ open, onOpenChange }: AdminDashboardProps) {
  const { user: currentFirebaseUser, isAdmin } = useAuth();

  const [users, setUsers] = useState<UserProfile[]>([]);
  const [uploads, setUploads] = useState<UploadRecord[]>([]);
  const [activity, setActivity] = useState<AdminDailyActivity[]>([]);
  const [auditEntries, setAuditEntries] = useState<AdminAuditEntry[]>([]);
  const [loading, setLoading] = useState(false);
  const [inviteOpen, setInviteOpen] = useState(false);
  const [userSearch, setUserSearch] = useState('');
  const [uploadSearch, setUploadSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'suspended'>('all');
  const [roleFilter, setRoleFilter] = useState<'all' | 'user' | 'admin'>('all');
  const [actionInProgress, setActionInProgress] = useState<string | null>(null);
  const [newUser, setNewUser] = useState<Omit<ProvisionUserInput, 'displayName'> & {
    firstName: string;
    lastName: string;
  }>({
    username: '',
    email: '',
    firstName: '',
    lastName: '',
    role: 'user',
    creditScore: 650,
  });
  const [creditScoreDrafts, setCreditScoreDrafts] = useState<Record<string, string>>({});

  const loadAdminData = useCallback(async () => {
    if (!isAdmin) return;
    setLoading(true);
    try {
      const [userResult, uploadResult, activityResult, auditResult] = await Promise.allSettled([
        fetchAllUsers(),
        fetchAllUploads(),
        fetchAdminActivity(),
        fetchAdminAudit(),
      ]);
      if (userResult.status === 'fulfilled') {
        setUsers(userResult.value);
        setCreditScoreDrafts(
          Object.fromEntries(
            userResult.value.map((user) => [user.uid, String(user.creditScore ?? 650)])
          )
        );
      } else {
        console.error('[Admin] Could not load provisioned users:', userResult.reason);
        toast.error(
          userResult.reason instanceof Error
            ? userResult.reason.message
            : 'Could not load provisioned users'
        );
      }
      if (uploadResult.status === 'fulfilled') {
        setUploads(uploadResult.value);
      } else {
        console.error('[Admin] Could not load statement uploads:', uploadResult.reason);
        toast.error('Could not load statement uploads');
      }
      if (activityResult.status === 'fulfilled') {
        setActivity(activityResult.value);
      } else {
        console.error('[Admin] Could not load analysis activity:', activityResult.reason);
        toast.error('Could not load analysis activity');
      }
      if (auditResult.status === 'fulfilled') {
        setAuditEntries(auditResult.value);
      } else {
        console.error('[Admin] Could not load audit activity:', auditResult.reason);
        toast.error('Could not load audit activity');
      }
    } finally {
      setLoading(false);
    }
  }, [isAdmin]);

  useEffect(() => {
    if (open && isAdmin) {
      void loadAdminData();
    }
  }, [open, isAdmin, loadAdminData]);

  const handleCreateUser = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setActionInProgress('create-user');
    try {
      const { firstName, lastName, ...userFields } = newUser;
      const createdUser = await createProvisionedUser({
        ...userFields,
        displayName: `${firstName.trim()} ${lastName.trim()}`.trim(),
      });
      setUsers((current) => [createdUser, ...current]);
      setNewUser({
        username: '',
        email: '',
        firstName: '',
        lastName: '',
        role: 'user',
        creditScore: 650,
      });
      setInviteOpen(false);
      toast.success(`Provisioned AD account ${createdUser.email}`);
    } catch (error) {
      console.error('[Admin] Could not provision AD user:', error);
      toast.error(
        error instanceof Error ? error.message : 'Could not provision the AD user.'
      );
    } finally {
      setActionInProgress(null);
    }
  };

  const handleUpdateCreditScore = async (user: UserProfile) => {
    const creditScore = Number(creditScoreDrafts[user.uid]);
    if (!Number.isInteger(creditScore) || creditScore < 0 || creditScore > 850) {
      toast.error('Credit score must be a whole number from 0 to 850.');
      return;
    }

    setActionInProgress(`credit-${user.uid}`);
    try {
      await updateUserCreditScore(user.uid, creditScore);
      setUsers((current) =>
        current.map((item) =>
          item.uid === user.uid ? { ...item, creditScore } : item
        )
      );
      toast.success(`Credit score updated for ${user.email}`);
    } catch (error) {
      console.error('[Admin] Could not update credit score:', error);
      toast.error(error instanceof Error ? error.message : 'Could not update credit score');
    } finally {
      setActionInProgress(null);
    }
  };

  // Handle Suspend/Unsuspend
  const handleToggleSuspend = async (u: UserProfile) => {
    if (u.uid === currentFirebaseUser?.uid) {
      toast.error('You cannot suspend your own account');
      return;
    }
    const newStatus = u.status === 'suspended' ? 'active' : 'suspended';
    setActionInProgress(u.uid);
    try {
      await toggleUserSuspension(u.uid, newStatus);
      setUsers((prev) =>
        prev.map((item) => (item.uid === u.uid ? { ...item, status: newStatus } : item))
      );
      toast.success(
        newStatus === 'suspended'
          ? `Suspended access for ${u.email}`
          : `Reactivated account for ${u.email}`
      );
    } catch (err) {
      console.error(err);
      toast.error('Failed to update user status');
    } finally {
      setActionInProgress(null);
    }
  };

  // Handle Role Toggle (admin <-> user)
  const handleToggleRole = async (u: UserProfile) => {
    if (u.uid === currentFirebaseUser?.uid) {
      toast.error('You cannot alter your own admin status');
      return;
    }
    const newRole = u.role === 'admin' ? 'user' : 'admin';
    setActionInProgress(u.uid);
    try {
      await updateUserRole(u.uid, newRole);
      setUsers((prev) =>
        prev.map((item) => (item.uid === u.uid ? { ...item, role: newRole } : item))
      );
      toast.success(`Updated ${u.email} to ${newRole}`);
    } catch (err) {
      console.error(err);
      toast.error('Failed to update role');
    } finally {
      setActionInProgress(null);
    }
  };

  // Handle Delete User
  const handleDeleteUser = async (u: UserProfile) => {
    if (u.uid === currentFirebaseUser?.uid) {
      toast.error('You cannot delete your own account');
      return;
    }
    if (!window.confirm(`Permanently delete ${u.email} and their saved analysis history?`)) {
      return;
    }
    setActionInProgress(u.uid);
    try {
      await deleteUserRecord(u.uid);
      setUsers((prev) => prev.filter((item) => item.uid !== u.uid));
      toast.success(`Deleted user record for ${u.email}`);
    } catch (err) {
      console.error(err);
      toast.error('Failed to delete user');
    } finally {
      setActionInProgress(null);
    }
  };

  // Handle Delete Upload
  const handleDeleteUpload = async (upload: UploadRecord) => {
    if (!window.confirm(`Delete upload record "${upload.fileName}"?`)) {
      return;
    }
    setActionInProgress(upload.id);
    try {
      await deleteUploadRecord(upload.id);
      setUploads((prev) => prev.filter((item) => item.id !== upload.id));
      toast.success(`Deleted statement record "${upload.fileName}"`);
    } catch (err) {
      console.error(err);
      toast.error('Failed to delete upload record');
    } finally {
      setActionInProgress(null);
    }
  };

  const handleExport = () => {
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(
      workbook,
      XLSX.utils.json_to_sheet(
        users.map((user) => ({
          Name: user.displayName,
          Email: user.email,
          Role: user.role,
          Status: user.status,
          'Credit score': user.creditScore,
          Analyses: user.uploadedFilesCount,
          'Successful analyses': user.successfulAnalyses,
          'Failed analyses': user.failedAnalyses,
          Transactions: user.transactionCount,
          'Last active': user.lastActiveAt,
        }))
      ),
      'Staff'
    );
    XLSX.utils.book_append_sheet(
      workbook,
      XLSX.utils.json_to_sheet(
        uploads.map((report) => ({
          Statement: report.fileName,
          User: report.userName,
          Email: report.userEmail,
          Transactions: report.rowCount,
          'Closing balance': report.closingBalance,
          'Net cash flow': report.netCashFlow,
          'Analyzed at': report.uploadedAt,
        }))
      ),
      'Analyses'
    );
    XLSX.utils.book_append_sheet(
      workbook,
      XLSX.utils.json_to_sheet(
        auditEntries.map((entry) => ({
          Action: entry.action,
          Actor: entry.actorName,
          Email: entry.actorEmail,
          Entity: entry.entityType,
          'Entity ID': entry.entityId,
          Details: typeof entry.details === 'string' ? entry.details : JSON.stringify(entry.details),
          Date: entry.createdAt,
        }))
      ),
      'Audit logs'
    );
    XLSX.writeFile(workbook, 'statement-analyzer-admin.xlsx');
  };

  // Filtered users
  const filteredUsers = useMemo(() => {
    return users.filter((u) => {
      const matchesSearch =
        u.email?.toLowerCase().includes(userSearch.toLowerCase()) ||
        u.displayName?.toLowerCase().includes(userSearch.toLowerCase()) ||
        u.uid?.toLowerCase().includes(userSearch.toLowerCase());
      const matchesStatus = statusFilter === 'all' || u.status === statusFilter;
      const matchesRole = roleFilter === 'all' || u.role === roleFilter;
      return matchesSearch && matchesStatus && matchesRole;
    });
  }, [users, userSearch, statusFilter, roleFilter]);

  // Filtered uploads
  const filteredUploads = useMemo(() => {
    return uploads.filter((item) => {
      return (
        item.fileName?.toLowerCase().includes(uploadSearch.toLowerCase()) ||
        item.userEmail?.toLowerCase().includes(uploadSearch.toLowerCase()) ||
        item.userName?.toLowerCase().includes(uploadSearch.toLowerCase())
      );
    });
  }, [uploads, uploadSearch]);

  const activeCount = users.filter((u) => u.status === 'active').length;
  const suspendedCount = users.filter((u) => u.status === 'suspended').length;
  const adminCount = users.filter((u) => u.role === 'admin').length;
  const userActivity = [...users]
    .filter((user) => (user.successfulAnalyses || 0) + (user.failedAnalyses || 0) > 0)
    .sort(
      (left, right) =>
        (right.successfulAnalyses || 0) +
        (right.failedAnalyses || 0) -
        ((left.successfulAnalyses || 0) + (left.failedAnalyses || 0))
    )
    .slice(0, 10)
    .map((user) => ({
      name: user.displayName || user.email,
      successful: user.successfulAnalyses || 0,
      failed: user.failedAnalyses || 0,
    }));

  if (!isAdmin) return null;

  return (
    <>
      <div
        className={`fixed inset-0 z-40 overflow-y-auto bg-[#f4f7fc] text-slate-900 ${
          open ? '' : 'hidden'
        }`}
        aria-hidden={!open}
      >
        <main className="mx-auto min-h-screen max-w-[1540px] px-4 py-6 sm:px-7 lg:px-10">
          <header className="flex flex-wrap items-center justify-between gap-4">
            <div>
              <h1 className="text-2xl font-bold tracking-tight text-[#102d55] sm:text-3xl">
                System Control Panel
              </h1>
              <p className="mt-1 text-sm text-slate-500">
                Staff accounts, analysis activity, and audit data
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Button
                id="admin-refresh-btn"
                variant="outline"
                onClick={() => void loadAdminData()}
                disabled={loading}
                className="gap-2 rounded-xl border-slate-200 bg-white"
              >
                <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
                Refresh data
              </Button>
              <Button
                onClick={() => setInviteOpen(true)}
                className="gap-2 rounded-xl border border-emerald-700/20 bg-white text-emerald-800 hover:bg-emerald-50"
                variant="outline"
              >
                <UserPlus className="h-4 w-4" />
                Invite Staff
              </Button>
              <Button
                onClick={handleExport}
                className="gap-2 rounded-xl bg-emerald-800 text-white hover:bg-emerald-900"
              >
                <Download className="h-4 w-4" />
                Export Excel (.xlsx)
              </Button>
              <Button variant="ghost" onClick={() => onOpenChange(false)}>
                Back
              </Button>
            </div>
          </header>

        {/* Top Metric Cards */}
        <div className="grid grid-cols-2 gap-3 py-6 sm:grid-cols-3 xl:grid-cols-5">
          <div className="p-3 bg-muted/40 rounded-lg border">
            <div className="flex items-center justify-between text-muted-foreground">
              <span className="text-xs font-medium">Total Users</span>
              <Users className="w-3.5 h-3.5 text-primary" />
            </div>
            <div className="text-xl font-bold mt-1">{users.length}</div>
            <div className="text-[10px] text-muted-foreground mt-0.5">
              {adminCount} Admin{adminCount === 1 ? '' : 's'}
            </div>
          </div>

          <div className="p-3 bg-emerald-50/50 rounded-lg border border-emerald-200/60">
            <div className="flex items-center justify-between text-emerald-800">
              <span className="text-xs font-medium">Active Accounts</span>
              <UserCheck className="w-3.5 h-3.5 text-emerald-600" />
            </div>
            <div className="text-xl font-bold text-emerald-950 mt-1">{activeCount}</div>
            <div className="text-[10px] text-emerald-700 mt-0.5">Full upload privileges</div>
          </div>

          <div className="p-3 bg-red-50/50 rounded-lg border border-red-200/60">
            <div className="flex items-center justify-between text-red-800">
              <span className="text-xs font-medium">Suspended</span>
              <UserX className="w-3.5 h-3.5 text-red-600" />
            </div>
            <div className="text-xl font-bold text-red-950 mt-1">{suspendedCount}</div>
            <div className="text-[10px] text-red-700 mt-0.5">Restricted from uploads</div>
          </div>

          <div className="p-3 bg-blue-50/50 rounded-lg border border-blue-200/60">
            <div className="flex items-center justify-between text-blue-800">
              <span className="text-xs font-medium">Bank Statements</span>
              <FileSpreadsheet className="w-3.5 h-3.5 text-blue-600" />
            </div>
            <div className="text-xl font-bold text-blue-950 mt-1">{uploads.length}</div>
            <div className="text-[10px] text-blue-700 mt-0.5">Analyzed & logged</div>
          </div>
          <div className="p-3 bg-violet-50/60 rounded-lg border border-violet-200/60">
            <div className="flex items-center justify-between text-violet-800">
              <span className="text-xs font-medium">Audit events</span>
              <ClipboardList className="w-3.5 h-3.5" />
            </div>
            <div className="text-xl font-bold text-violet-950 mt-1">{auditEntries.length}</div>
            <div className="text-[10px] text-violet-700 mt-0.5">Most recent records</div>
          </div>
        </div>

        {/* Control panel sections */}
        <Tabs defaultValue="overview" className="flex min-h-[65vh] flex-col">
          <div className="flex items-center justify-between pb-2">
            <TabsList className="flex h-auto flex-wrap justify-start gap-2 bg-transparent p-0">
              <TabsTrigger value="overview" className="gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2 data-[state=active]:border-emerald-300 data-[state=active]:bg-emerald-50 data-[state=active]:text-emerald-900">
                <Activity className="w-3.5 h-3.5" />
                Overview
              </TabsTrigger>
              <TabsTrigger value="analyses" className="gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2 data-[state=active]:border-emerald-300 data-[state=active]:bg-emerald-50 data-[state=active]:text-emerald-900">
                <FileSpreadsheet className="w-3.5 h-3.5" />
                Analyses ({uploads.length})
              </TabsTrigger>
              <TabsTrigger value="audit" className="gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2 data-[state=active]:border-emerald-300 data-[state=active]:bg-emerald-50 data-[state=active]:text-emerald-900">
                <ClipboardList className="w-3.5 h-3.5" />
                Audit Logs ({auditEntries.length})
              </TabsTrigger>
              <TabsTrigger value="staff" className="gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2 data-[state=active]:border-emerald-300 data-[state=active]:bg-emerald-50 data-[state=active]:text-emerald-900">
                <Users className="w-3.5 h-3.5" />
                Staff ({users.length})
              </TabsTrigger>
            </TabsList>
          </div>

          {/* Staff management */}
          <TabsContent value="staff" className="flex flex-col space-y-3">
            {/* Search & Filter Bar */}
            <div className="flex flex-wrap gap-2 items-center">
              <div className="relative flex-1 min-w-[200px]">
                <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-muted-foreground" />
                <Input
                  id="admin-user-search-input"
                  placeholder="Search user by email or name..."
                  value={userSearch}
                  onChange={(e) => setUserSearch(e.target.value)}
                  className="pl-8 h-8 text-xs"
                />
              </div>

              <div className="flex items-center gap-1.5">
                <span className="text-xs text-muted-foreground">Status:</span>
                <div className="flex rounded-md border p-0.5 bg-muted/40">
                  <button
                    onClick={() => setStatusFilter('all')}
                    className={`px-2 py-0.5 text-xs rounded-sm transition-colors ${
                      statusFilter === 'all' ? 'bg-background font-semibold shadow-xs' : 'text-muted-foreground'
                    }`}
                  >
                    All
                  </button>
                  <button
                    onClick={() => setStatusFilter('active')}
                    className={`px-2 py-0.5 text-xs rounded-sm transition-colors ${
                      statusFilter === 'active' ? 'bg-background text-emerald-700 font-semibold shadow-xs' : 'text-muted-foreground'
                    }`}
                  >
                    Active
                  </button>
                  <button
                    onClick={() => setStatusFilter('suspended')}
                    className={`px-2 py-0.5 text-xs rounded-sm transition-colors ${
                      statusFilter === 'suspended' ? 'bg-background text-red-700 font-semibold shadow-xs' : 'text-muted-foreground'
                    }`}
                  >
                    Suspended
                  </button>
                </div>
              </div>

              <div className="flex items-center gap-1.5">
                <span className="text-xs text-muted-foreground">Role:</span>
                <div className="flex rounded-md border p-0.5 bg-muted/40">
                  <button
                    onClick={() => setRoleFilter('all')}
                    className={`px-2 py-0.5 text-xs rounded-sm transition-colors ${
                      roleFilter === 'all' ? 'bg-background font-semibold shadow-xs' : 'text-muted-foreground'
                    }`}
                  >
                    All
                  </button>
                  <button
                    onClick={() => setRoleFilter('user')}
                    className={`px-2 py-0.5 text-xs rounded-sm transition-colors ${
                      roleFilter === 'user' ? 'bg-background font-semibold shadow-xs' : 'text-muted-foreground'
                    }`}
                  >
                    Users
                  </button>
                  <button
                    onClick={() => setRoleFilter('admin')}
                    className={`px-2 py-0.5 text-xs rounded-sm transition-colors ${
                      roleFilter === 'admin' ? 'bg-background text-amber-700 font-semibold shadow-xs' : 'text-muted-foreground'
                    }`}
                  >
                    Admins
                  </button>
                </div>
              </div>
            </div>

            {/* Users Table */}
            <div className="flex-1 overflow-auto border rounded-md">
              <table className="w-full text-xs text-left border-collapse">
                <thead className="bg-muted/50 text-muted-foreground sticky top-0 border-b">
                  <tr>
                    <th className="p-2.5 font-semibold">User</th>
                    <th className="p-2.5 font-semibold">Role</th>
                    <th className="p-2.5 font-semibold">Status</th>
                    <th className="p-2.5 font-semibold text-center">Analyses</th>
                    <th className="p-2.5 font-semibold text-center">Credit score</th>
                    <th className="p-2.5 font-semibold">Last Active</th>
                    <th className="p-2.5 font-semibold text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {filteredUsers.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="p-6 text-center text-muted-foreground">
                        No registered users found matching your filters.
                      </td>
                    </tr>
                  ) : (
                    filteredUsers.map((u) => {
                      const isSelf = u.uid === currentFirebaseUser?.uid;
                      const isProcessing = actionInProgress === u.uid;

                      return (
                        <tr key={u.uid} className="hover:bg-muted/30 transition-colors">
                          <td className="p-2.5">
                            <div className="flex items-center gap-2.5">
                              <Avatar className="h-7 w-7">
                                <AvatarImage src={u.photoURL} />
                                <AvatarFallback className="text-[10px]">
                                  {(u.displayName || u.email || 'U').substring(0, 2).toUpperCase()}
                                </AvatarFallback>
                              </Avatar>
                              <div className="truncate max-w-[200px]">
                                <p className="font-semibold text-foreground truncate leading-tight">
                                  {u.displayName || 'No Name'}
                                  {isSelf && (
                                    <span className="ml-1 text-[10px] text-muted-foreground font-normal">
                                      (You)
                                    </span>
                                  )}
                                </p>
                                <p className="text-muted-foreground text-[11px] truncate">{u.email}</p>
                              </div>
                            </div>
                          </td>
                          <td className="p-2.5">
                            {u.role === 'admin' ? (
                              <Badge className="bg-amber-100 text-amber-900 border-amber-300 text-[10px] font-medium">
                                Admin
                              </Badge>
                            ) : (
                              <Badge variant="outline" className="text-[10px] font-normal text-muted-foreground">
                                User
                              </Badge>
                            )}
                          </td>
                          <td className="p-2.5">
                            {u.status === 'suspended' ? (
                              <Badge variant="destructive" className="text-[10px] font-medium">
                                Suspended
                              </Badge>
                            ) : (
                              <Badge className="bg-emerald-100 text-emerald-800 border-emerald-300 text-[10px] font-medium">
                                Active
                              </Badge>
                            )}
                          </td>
                          <td className="p-2.5 text-center font-medium">
                            {u.uploadedFilesCount || 0}
                          </td>
                          <td className="p-2.5">
                            <div className="flex items-center justify-center gap-1">
                              <Input
                                aria-label={`${u.displayName} credit score`}
                                type="number"
                                min={0}
                                max={850}
                                step={1}
                                disabled={isProcessing}
                                value={creditScoreDrafts[u.uid] ?? String(u.creditScore ?? 650)}
                                onChange={(event) =>
                                  setCreditScoreDrafts((current) => ({
                                    ...current,
                                    [u.uid]: event.target.value,
                                  }))
                                }
                                className="h-7 w-20 px-2 text-center text-xs"
                              />
                              <Button
                                size="sm"
                                variant="outline"
                                disabled={
                                  isProcessing ||
                                  Number(creditScoreDrafts[u.uid]) === (u.creditScore ?? 650)
                                }
                                onClick={() => void handleUpdateCreditScore(u)}
                                className="h-7 px-2 text-[10px]"
                              >
                                Save
                              </Button>
                            </div>
                          </td>
                          <td className="p-2.5 text-muted-foreground text-[11px]">
                            {u.lastActiveAt
                              ? new Date(u.lastActiveAt).toLocaleDateString(undefined, {
                                  month: 'short',
                                  day: 'numeric',
                                  hour: '2-digit',
                                  minute: '2-digit',
                                })
                              : 'Never'}
                          </td>
                          <td className="p-2.5 text-right">
                            <div className="flex items-center justify-end gap-1.5">
                              {/* Suspend / Unsuspend Button */}
                              <Button
                                size="sm"
                                variant={u.status === 'suspended' ? 'outline' : 'secondary'}
                                disabled={isSelf || isProcessing}
                                onClick={() => handleToggleSuspend(u)}
                                className={`h-7 px-2 text-[11px] font-medium ${
                                  u.status === 'suspended'
                                    ? 'text-emerald-700 border-emerald-300 hover:bg-emerald-50'
                                    : 'text-amber-800 hover:bg-amber-100'
                                }`}
                              >
                                {u.status === 'suspended' ? (
                                  <>
                                    <UserCheck className="w-3 h-3 mr-1" />
                                    Activate
                                  </>
                                ) : (
                                  <>
                                    <UserX className="w-3 h-3 mr-1" />
                                    Suspend
                                  </>
                                )}
                              </Button>

                              {/* Promote / Demote Role */}
                              <Button
                                size="sm"
                                variant="outline"
                                disabled={isSelf || isProcessing}
                                onClick={() => handleToggleRole(u)}
                                className="h-7 px-2 text-[11px] font-medium text-slate-700 hover:bg-slate-100"
                              >
                                {u.role === 'admin' ? 'Make User' : 'Make Admin'}
                              </Button>

                              {/* Delete User */}
                              <Button
                                size="sm"
                                variant="ghost"
                                disabled={isSelf || isProcessing}
                                onClick={() => handleDeleteUser(u)}
                                className="h-7 w-7 p-0 text-red-600 hover:text-red-700 hover:bg-red-50"
                                title="Delete user record"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </Button>
                            </div>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </TabsContent>

          <TabsContent value="overview" className="space-y-4">
            <div className="grid gap-4 lg:grid-cols-2">
              <section className="rounded-lg border bg-card p-4">
                <h3 className="text-sm font-semibold">Analyses by user</h3>
                <p className="mb-3 text-xs text-muted-foreground">
                  Successful and failed statement analysis records across all users.
                </p>
                {userActivity.length === 0 ? (
                  <div className="flex h-64 items-center justify-center text-sm text-muted-foreground">
                    No saved analysis activity yet.
                  </div>
                ) : (
                  <ResponsiveContainer width="100%" height={280}>
                    <BarChart data={userActivity} margin={{ top: 8, right: 12, bottom: 8, left: 4 }}>
                      <CartesianGrid strokeDasharray="3 3" vertical={false} />
                      <XAxis dataKey="name" tick={{ fontSize: 10 }} interval={0} angle={-20} textAnchor="end" height={55} />
                      <YAxis allowDecimals={false} tick={{ fontSize: 10 }} />
                      <Tooltip />
                      <Legend wrapperStyle={{ fontSize: 11 }} />
                      <Bar dataKey="successful" name="Successful" stackId="analyses" fill="#059669" radius={[3, 3, 0, 0]} />
                      <Bar dataKey="failed" name="Failed" stackId="analyses" fill="#ef4444" radius={[3, 3, 0, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                )}
              </section>

              <section className="rounded-lg border bg-card p-4">
                <h3 className="text-sm font-semibold">Daily activity</h3>
                <p className="mb-3 text-xs text-muted-foreground">
                  Analysis outcomes and transactions processed over the last 14 days.
                </p>
                {activity.length === 0 ? (
                  <div className="flex h-64 items-center justify-center text-sm text-muted-foreground">
                    No activity recorded in the last 14 days.
                  </div>
                ) : (
                  <ResponsiveContainer width="100%" height={280}>
                    <BarChart data={activity} margin={{ top: 8, right: 12, bottom: 4, left: 4 }}>
                      <CartesianGrid strokeDasharray="3 3" vertical={false} />
                      <XAxis
                        dataKey="date"
                        tick={{ fontSize: 10 }}
                        tickFormatter={(value: string) =>
                          new Date(`${value}T00:00:00`).toLocaleDateString(undefined, {
                            month: 'short',
                            day: 'numeric',
                          })
                        }
                      />
                      <YAxis allowDecimals={false} tick={{ fontSize: 10 }} />
                      <Tooltip />
                      <Legend wrapperStyle={{ fontSize: 11 }} />
                      <Bar dataKey="successful" name="Successful" fill="#059669" radius={[3, 3, 0, 0]} />
                      <Bar dataKey="failed" name="Failed" fill="#ef4444" radius={[3, 3, 0, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                )}
              </section>
            </div>

            <section className="rounded-lg border bg-card p-4">
              <h3 className="mb-3 text-sm font-semibold">User activity summary</h3>
              <div className="overflow-auto">
                <table className="w-full text-xs text-left">
                  <thead className="border-b text-muted-foreground">
                    <tr>
                      <th className="p-2">User</th>
                      <th className="p-2 text-right">Successful</th>
                      <th className="p-2 text-right">Failed</th>
                      <th className="p-2 text-right">Transactions</th>
                      <th className="p-2 text-right">Last analysis</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y">
                    {users.map((user) => (
                      <tr key={user.uid}>
                        <td className="p-2">
                          <span className="font-medium">{user.displayName}</span>
                          <span className="ml-2 text-muted-foreground">{user.email}</span>
                        </td>
                        <td className="p-2 text-right">{user.successfulAnalyses || 0}</td>
                        <td className="p-2 text-right">{user.failedAnalyses || 0}</td>
                        <td className="p-2 text-right">{user.transactionCount || 0}</td>
                        <td className="p-2 text-right text-muted-foreground">
                          {user.lastAnalysisAt
                            ? new Date(user.lastAnalysisAt).toLocaleString()
                            : 'Never'}
                        </td>
                      </tr>
                    ))}
                    {users.length === 0 && (
                      <tr>
                        <td colSpan={5} className="p-5 text-center text-muted-foreground">
                          No users found.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </section>

            <div className="grid gap-4 lg:grid-cols-2">
              <section className="rounded-lg border bg-card p-4">
                <div className="mb-3 flex items-center justify-between">
                  <h3 className="text-sm font-semibold">Recent analyses</h3>
                  <span className="text-xs text-muted-foreground">{uploads.length} total</span>
                </div>
                <div className="space-y-2">
                  {uploads.slice(0, 5).map((report) => (
                    <div key={report.id} className="flex items-center justify-between gap-3 rounded-lg bg-slate-50 px-3 py-2">
                      <div className="min-w-0">
                        <p className="truncate text-xs font-medium">{report.fileName}</p>
                        <p className="truncate text-[11px] text-muted-foreground">
                          {report.userName} · {report.userEmail}
                        </p>
                      </div>
                      <span className="shrink-0 text-[11px] text-muted-foreground">
                        {report.uploadedAt ? new Date(report.uploadedAt).toLocaleDateString() : '—'}
                      </span>
                    </div>
                  ))}
                  {uploads.length === 0 && (
                    <p className="rounded-lg bg-slate-50 p-5 text-center text-xs text-muted-foreground">
                      No analysis records available.
                    </p>
                  )}
                </div>
              </section>
              <section className="rounded-lg border bg-card p-4">
                <div className="mb-3 flex items-center justify-between">
                  <h3 className="text-sm font-semibold">Recent audit activity</h3>
                  <span className="text-xs text-muted-foreground">{auditEntries.length} records</span>
                </div>
                <div className="space-y-2">
                  {auditEntries.slice(0, 5).map((entry) => (
                    <div key={entry.id} className="flex items-center justify-between gap-3 rounded-lg bg-slate-50 px-3 py-2">
                      <div className="min-w-0">
                        <p className="truncate text-xs font-medium">{entry.action.replaceAll('_', ' ')}</p>
                        <p className="truncate text-[11px] text-muted-foreground">
                          {entry.actorName}{entry.actorEmail ? ` · ${entry.actorEmail}` : ''}
                        </p>
                      </div>
                      <span className="shrink-0 text-[11px] text-muted-foreground">
                        {entry.createdAt ? new Date(entry.createdAt).toLocaleDateString() : '—'}
                      </span>
                    </div>
                  ))}
                  {auditEntries.length === 0 && (
                    <p className="rounded-lg bg-slate-50 p-5 text-center text-xs text-muted-foreground">
                      No audit records available.
                    </p>
                  )}
                </div>
              </section>
            </div>
          </TabsContent>

          {/* Uploads Tab Content */}
          <TabsContent value="analyses" className="flex flex-col space-y-3">
            <div className="flex items-center justify-between">
              <div className="relative flex-1 max-w-sm">
                <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-muted-foreground" />
                <Input
                  id="admin-upload-search-input"
                  placeholder="Search file name or uploader..."
                  value={uploadSearch}
                  onChange={(e) => setUploadSearch(e.target.value)}
                  className="pl-8 h-8 text-xs"
                />
              </div>
              <span className="text-xs text-muted-foreground">
                Showing {filteredUploads.length} statement records
              </span>
            </div>

            <div className="flex-1 overflow-auto border rounded-md">
              <table className="w-full text-xs text-left border-collapse">
                <thead className="bg-muted/50 text-muted-foreground sticky top-0 border-b">
                  <tr>
                    <th className="p-2.5 font-semibold">File Details</th>
                    <th className="p-2.5 font-semibold">Uploaded By</th>
                    <th className="p-2.5 font-semibold">Date & Time</th>
                    <th className="p-2.5 font-semibold">Closing Balance</th>
                    <th className="p-2.5 font-semibold">Net Cash Flow</th>
                    <th className="p-2.5 font-semibold text-center">Health Score</th>
                    <th className="p-2.5 font-semibold text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {filteredUploads.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="p-6 text-center text-muted-foreground">
                        No bank statements recorded yet.
                      </td>
                    </tr>
                  ) : (
                    filteredUploads.map((item) => (
                      <tr key={item.id} className="hover:bg-muted/30 transition-colors">
                        <td className="p-2.5">
                          <div className="flex items-center gap-2">
                            <FileSpreadsheet className="w-4 h-4 text-primary shrink-0" />
                            <div>
                              <p className="font-semibold text-foreground">{item.fileName}</p>
                              <p className="text-[10px] text-muted-foreground">
                                {item.rowCount ? `${item.rowCount} transactions` : 'Analyzed file'} •{' '}
                                {item.fileSize ? `${Math.round(item.fileSize / 1024)} KB` : 'N/A'}
                              </p>
                            </div>
                          </div>
                        </td>
                        <td className="p-2.5">
                          <p className="font-medium text-foreground">{item.userName || 'User'}</p>
                          <p className="text-[10px] text-muted-foreground">{item.userEmail}</p>
                        </td>
                        <td className="p-2.5 text-muted-foreground text-[11px]">
                          {item.uploadedAt
                            ? new Date(item.uploadedAt).toLocaleString(undefined, {
                                month: 'short',
                                day: 'numeric',
                                hour: '2-digit',
                                minute: '2-digit',
                              })
                            : 'N/A'}
                        </td>
                        <td className="p-2.5 font-mono">
                          ${(item.closingBalance || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                        </td>
                        <td className="p-2.5 font-mono">
                          <span
                            className={
                              (item.netCashFlow || 0) >= 0 ? 'text-emerald-700' : 'text-red-700'
                            }
                          >
                            {(item.netCashFlow || 0) >= 0 ? '+' : ''}$
                            {(item.netCashFlow || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                          </span>
                        </td>
                        <td className="p-2.5 text-center">
                          <Badge
                            variant="outline"
                            className={`text-[10px] font-mono ${
                              (item.healthScore || 0) >= 70
                                ? 'bg-emerald-50 text-emerald-800 border-emerald-300'
                                : (item.healthScore || 0) >= 50
                                ? 'bg-amber-50 text-amber-800 border-amber-300'
                                : 'bg-red-50 text-red-800 border-red-300'
                            }`}
                          >
                            {item.healthScore ? `${item.healthScore}/100` : 'N/A'}
                          </Badge>
                        </td>
                        <td className="p-2.5 text-right">
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() => handleDeleteUpload(item)}
                            className="h-7 w-7 p-0 text-red-600 hover:text-red-700 hover:bg-red-50"
                            title="Delete upload entry"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </Button>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </TabsContent>

          <TabsContent value="audit" className="space-y-3">
            <section className="overflow-hidden rounded-xl border bg-white">
              <div className="border-b px-4 py-3">
                <h2 className="font-semibold">Audit logs</h2>
                <p className="text-xs text-muted-foreground">
                  Recent user sign-ins, analyses, and administrator changes.
                </p>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full min-w-[760px] text-left text-xs">
                  <thead className="bg-slate-50 text-muted-foreground">
                    <tr>
                      <th className="p-3">Activity</th>
                      <th className="p-3">Performed by</th>
                      <th className="p-3">Record</th>
                      <th className="p-3">Details</th>
                      <th className="p-3">Date</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y">
                    {auditEntries.map((entry) => (
                      <tr key={entry.id}>
                        <td className="p-3 font-medium">{entry.action.replaceAll('_', ' ')}</td>
                        <td className="p-3">
                          <div>{entry.actorName}</div>
                          <div className="text-[11px] text-muted-foreground">{entry.actorEmail}</div>
                        </td>
                        <td className="p-3">
                          {entry.entityType}
                          {entry.entityId ? ` · ${entry.entityId}` : ''}
                        </td>
                        <td className="max-w-[280px] truncate p-3 text-muted-foreground">
                          {typeof entry.details === 'string'
                            ? entry.details
                            : entry.details
                              ? JSON.stringify(entry.details)
                              : '—'}
                        </td>
                        <td className="whitespace-nowrap p-3 text-muted-foreground">
                          {entry.createdAt ? new Date(entry.createdAt).toLocaleString() : '—'}
                        </td>
                      </tr>
                    ))}
                    {auditEntries.length === 0 && (
                      <tr>
                        <td colSpan={5} className="p-8 text-center text-muted-foreground">
                          No audit activity has been recorded yet.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </section>
          </TabsContent>
        </Tabs>
        </main>
      </div>

      <Dialog
        open={open && inviteOpen}
        onOpenChange={setInviteOpen}
      >
        <DialogContent className="max-w-2xl rounded-2xl bg-white p-7">
          <DialogHeader className="text-left">
            <DialogTitle className="text-xl">Invite Staff Member</DialogTitle>
            <DialogDescription>
              Create a staff profile. They will sign in with their existing Active Directory account.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleCreateUser} className="space-y-5">
            <div className="grid gap-4 sm:grid-cols-2">
              <label className="space-y-1.5 text-sm font-medium">
                First name
                <Input
                  autoComplete="given-name"
                  placeholder="e.g. Amina"
                  maxLength={80}
                  required
                  value={newUser.firstName}
                  onChange={(event) =>
                    setNewUser((current) => ({ ...current, firstName: event.target.value }))
                  }
                />
              </label>
              <label className="space-y-1.5 text-sm font-medium">
                Last name
                <Input
                  autoComplete="family-name"
                  placeholder="e.g. Yusuf"
                  maxLength={80}
                  required
                  value={newUser.lastName}
                  onChange={(event) =>
                    setNewUser((current) => ({ ...current, lastName: event.target.value }))
                  }
                />
              </label>
              <label className="space-y-1.5 text-sm font-medium">
                AD username
                <Input
                  autoComplete="off"
                  placeholder="e.g. ayusuf"
                  maxLength={64}
                  required
                  value={newUser.username}
                  onChange={(event) =>
                    setNewUser((current) => ({ ...current, username: event.target.value }))
                  }
                />
              </label>
              <label className="space-y-1.5 text-sm font-medium">
                Corporate email
                <Input
                  type="email"
                  autoComplete="email"
                  placeholder="name@company.com"
                  maxLength={254}
                  required
                  value={newUser.email}
                  onChange={(event) =>
                    setNewUser((current) => ({ ...current, email: event.target.value }))
                  }
                />
              </label>
              <label className="space-y-1.5 text-sm font-medium">
                Assigned role
                <select
                  aria-label="Assigned role"
                  value={newUser.role}
                  onChange={(event) =>
                    setNewUser((current) => ({
                      ...current,
                      role: event.target.value as 'user' | 'admin',
                    }))
                  }
                  className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
                >
                  <option value="user">User</option>
                  <option value="admin">Admin</option>
                </select>
              </label>
              <label className="space-y-1.5 text-sm font-medium">
                Authentication provider
                <select
                  aria-label="Authentication provider"
                  disabled
                  value="ad"
                  className="flex h-10 w-full rounded-md border border-input bg-slate-50 px-3 py-2 text-sm text-slate-600"
                >
                  <option value="ad">AD (Active Directory)</option>
                </select>
              </label>
              <label className="space-y-1.5 text-sm font-medium sm:col-span-2">
                Assigned credit score
                <Input
                  type="number"
                  min={0}
                  max={850}
                  step={1}
                  required
                  value={newUser.creditScore}
                  onChange={(event) =>
                    setNewUser((current) => ({
                      ...current,
                      creditScore: Number(event.target.value),
                    }))
                  }
                />
                <span className="block text-xs font-normal text-muted-foreground">
                  Enter a whole number between 0 and 850.
                </span>
              </label>
            </div>
            <DialogFooter className="gap-2">
              <Button
                type="button"
                variant="outline"
                onClick={() => setInviteOpen(false)}
              >
                Cancel
              </Button>
              <Button
                type="submit"
                disabled={actionInProgress === 'create-user'}
                className="gap-2 bg-emerald-800 text-white hover:bg-emerald-900"
              >
                <UserPlus className="h-4 w-4" />
                {actionInProgress === 'create-user' ? 'Creating profile...' : 'Create user profile'}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}
