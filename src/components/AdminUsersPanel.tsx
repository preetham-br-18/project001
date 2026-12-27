import React, { useEffect, useState } from 'react';
import { Shield, UserPlus, Edit3, Power, Trash2, CheckCircle2, AlertTriangle, X } from 'lucide-react';
import { AdminAccountStatus, AdminUserRecord } from '../types';
import { ADMIN_UIDS } from '../firebase/config';
import { dataService, FULL_ADMIN_PERMISSIONS } from '../services/dataService';
import { useAuth } from '../contexts/AuthContext';

export const AdminUsersPanel: React.FC = () => {
  const { user, isSuperAdmin } = useAuth();
  const [admins, setAdmins] = useState<AdminUserRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const [formOpen, setFormOpen] = useState(false);
  const [editingUid, setEditingUid] = useState<string | null>(null);
  const [uidInput, setUidInput] = useState('');
  const [emailInput, setEmailInput] = useState('');
  const [nameInput, setNameInput] = useState('');
  const [roleInput, setRoleInput] = useState<'admin' | 'super_admin'>('admin');
  const [statusInput, setStatusInput] = useState<AdminAccountStatus>('active');
  const [confirmDeleteUid, setConfirmDeleteUid] = useState<string | null>(null);

  const isBootstrapUid = (uid: string) =>
    ADMIN_UIDS.includes(uid as (typeof ADMIN_UIDS)[number]);

  const canManageAdmins = isSuperAdmin;

  useEffect(() => {
    if (!canManageAdmins) {
      setLoading(false);
      return;
    }
    setLoading(true);
    const unsub = dataService.subscribeAllAdminUsers(
      (list) => {
        setAdmins(list);
        setLoading(false);
        setError(null);
      },
      (err) => {
        setError(err.message);
        setLoading(false);
      }
    );
    return () => unsub();
  }, [canManageAdmins]);

  const resetForm = () => {
    setFormOpen(false);
    setEditingUid(null);
    setUidInput('');
    setEmailInput('');
    setNameInput('');
    setRoleInput('admin');
    setStatusInput('active');
  };

  const openEdit = (rec: AdminUserRecord) => {
    setEditingUid(rec.uid);
    setUidInput(rec.uid);
    setEmailInput(rec.email || '');
    setNameInput(rec.name || '');
    setRoleInput(rec.role === 'super_admin' ? 'super_admin' : 'admin');
    setStatusInput(rec.status || (rec.active ? 'active' : 'inactive'));
    setFormOpen(true);
    setStatusMsg(null);
    setError(null);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanUid = uidInput.trim();
    if (!/^[a-zA-Z0-9_-]{1,128}$/.test(cleanUid)) {
      setError('Firebase Auth UID must be 1–128 alphanumeric, underscore, or hyphen characters.');
      return;
    }
    setSaving(true);
    setError(null);
    setStatusMsg(null);
    try {
      const existing = admins.find((a) => a.uid === cleanUid);
      const isActive = statusInput === 'active';
      await dataService.saveAdminUserRecord({
        uid: cleanUid,
        email: emailInput.trim().toLowerCase() || undefined,
        name: nameInput.trim() || undefined,
        role: roleInput,
        status: statusInput,
        active: isActive,
        permissions: existing?.permissions?.length ? existing.permissions : FULL_ADMIN_PERMISSIONS,
        grantedBy: user?.uid,
        createdAt: existing?.createdAt,
      });
      setStatusMsg(editingUid ? `Updated administrator ${cleanUid}.` : `Added administrator ${cleanUid}.`);
      resetForm();
    } catch (err: any) {
      setError(err?.message || 'Failed to save administrator record.');
    } finally {
      setSaving(false);
    }
  };

  const handleToggleActive = async (rec: AdminUserRecord) => {
    if (isBootstrapUid(rec.uid)) return;
    setSaving(true);
    setError(null);
    setStatusMsg(null);
    const nextActive = !(rec.active && rec.status === 'active');
    try {
      await dataService.saveAdminUserRecord({
        ...rec,
        active: nextActive,
        status: nextActive ? 'active' : 'inactive',
        grantedBy: user?.uid,
      });
      setStatusMsg(
        nextActive ? `Reactivated administrator ${rec.email || rec.uid}.` : `Deactivated administrator ${rec.email || rec.uid}.`
      );
    } catch (err: any) {
      setError(err?.message || 'Failed to update administrator status.');
    } finally {
      setSaving(false);
    }
  };

  const handleConfirmDelete = async (uid: string) => {
    if (isBootstrapUid(uid)) return;
    setSaving(true);
    setError(null);
    setStatusMsg(null);
    try {
      await dataService.deleteAdminUserRecord(uid);
      setStatusMsg(`Removed administrator ${uid}.`);
      setConfirmDeleteUid(null);
    } catch (err: any) {
      setError(err?.message || 'Failed to remove administrator.');
    } finally {
      setSaving(false);
    }
  };

  if (!canManageAdmins) {
    return (
      <div className="bg-white rounded-2xl border border-[#E0DFDC] p-6 text-sm text-slate-600">
        Super Administrator privileges are required to manage administrator accounts.
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="bg-white rounded-2xl border border-[#E0DFDC] p-5 flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2 font-bold text-[#191919]">
            <Shield className="w-5 h-5 text-[#0A66C2]" />
            Administrator Access Management
          </div>
          <p className="text-xs text-slate-500 mt-1">
            Add, edit, deactivate, or remove delegated administrators stored in <code className="font-mono">adminUsers</code>.
            Core bootstrap Super Admin UIDs remain protected from accidental removal.
          </p>
        </div>
        <button
          type="button"
          onClick={() => {
            resetForm();
            setFormOpen(true);
          }}
          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-[#0A66C2] hover:bg-[#084e96] text-white text-xs font-semibold cursor-pointer"
        >
          <UserPlus className="w-3.5 h-3.5" /> Add Administrator
        </button>
      </div>

      {statusMsg && (
        <div className="flex items-center gap-2 px-4 py-3 rounded-xl bg-emerald-50 border border-emerald-200 text-[#057642] text-xs font-medium">
          <CheckCircle2 className="w-4 h-4 shrink-0" /> {statusMsg}
        </div>
      )}

      {error && (
        <div className="flex items-center gap-2 px-4 py-3 rounded-xl bg-red-50 border border-red-200 text-red-700 text-xs font-medium">
          <AlertTriangle className="w-4 h-4 shrink-0" /> {error}
        </div>
      )}

      {formOpen && (
        <form onSubmit={handleSubmit} className="bg-white rounded-2xl border border-[#E0DFDC] p-5 space-y-4 text-xs">
          <div className="flex items-center justify-between">
            <h3 className="font-bold text-[#191919] text-sm">
              {editingUid ? 'Edit Administrator' : 'Add New Administrator'}
            </h3>
            <button type="button" onClick={resetForm} className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer">
              <X className="w-4 h-4" />
            </button>
          </div>
          <div className="grid sm:grid-cols-2 gap-3">
            <label className="space-y-1">
              <span className="font-semibold text-slate-700">Firebase Auth UID *</span>
              <input
                type="text"
                required
                disabled={Boolean(editingUid)}
                value={uidInput}
                onChange={(e) => setUidInput(e.target.value)}
                placeholder="e.g. 5nq3W9HD52cZDfodGLjJaSy6Bmr1"
                className="w-full px-3 py-2 rounded-xl border border-[#E0DFDC] disabled:bg-slate-50 font-mono"
              />
            </label>
            <label className="space-y-1">
              <span className="font-semibold text-slate-700">Email</span>
              <input
                type="email"
                value={emailInput}
                onChange={(e) => setEmailInput(e.target.value)}
                placeholder="admin@virintern.in"
                className="w-full px-3 py-2 rounded-xl border border-[#E0DFDC]"
              />
            </label>
            <label className="space-y-1">
              <span className="font-semibold text-slate-700">Display Name</span>
              <input
                type="text"
                value={nameInput}
                onChange={(e) => setNameInput(e.target.value)}
                placeholder="Administrator Name"
                className="w-full px-3 py-2 rounded-xl border border-[#E0DFDC]"
              />
            </label>
            <div className="grid grid-cols-2 gap-2">
              <label className="space-y-1">
                <span className="font-semibold text-slate-700">Role</span>
                <select
                  value={roleInput}
                  onChange={(e) => setRoleInput(e.target.value === 'super_admin' ? 'super_admin' : 'admin')}
                  className="w-full px-3 py-2 rounded-xl border border-[#E0DFDC] bg-white"
                >
                  <option value="admin">admin</option>
                  <option value="super_admin">super_admin</option>
                </select>
              </label>
              <label className="space-y-1">
                <span className="font-semibold text-slate-700">Status</span>
                <select
                  value={statusInput}
                  onChange={(e) => setStatusInput(e.target.value as AdminAccountStatus)}
                  className="w-full px-3 py-2 rounded-xl border border-[#E0DFDC] bg-white"
                >
                  <option value="active">active</option>
                  <option value="inactive">inactive</option>
                  <option value="suspended">suspended</option>
                  <option value="revoked">revoked</option>
                </select>
              </label>
            </div>
          </div>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={resetForm}
              className="px-4 py-2 rounded-full border border-[#E0DFDC] font-semibold text-slate-700 cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-4 py-2 rounded-full bg-[#0A66C2] hover:bg-[#084e96] disabled:opacity-50 text-white font-semibold cursor-pointer"
            >
              {saving ? 'Saving...' : editingUid ? 'Save Changes' : 'Create Administrator'}
            </button>
          </div>
        </form>
      )}

      <div className="bg-white rounded-2xl border border-[#E0DFDC] overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 border-b border-[#E0DFDC] text-slate-600">
              <tr>
                <th className="px-4 py-3 font-semibold">Administrator</th>
                <th className="px-4 py-3 font-semibold">UID</th>
                <th className="px-4 py-3 font-semibold">Role</th>
                <th className="px-4 py-3 font-semibold">Status</th>
                <th className="px-4 py-3 font-semibold text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading ? (
                <tr>
                  <td colSpan={5} className="px-4 py-6 text-center text-slate-500">
                    Loading administrators...
                  </td>
                </tr>
              ) : admins.length === 0 ? (
                <tr>
                  <td colSpan={5} className="px-4 py-6 text-center text-slate-500">
                    No delegated records in <code className="font-mono">adminUsers</code> yet. Core bootstrap Super Admins remain active via security rules.
                  </td>
                </tr>
              ) : (
                admins.map((rec) => {
                  const bootstrap = isBootstrapUid(rec.uid);
                  const isActive = rec.active && rec.status === 'active';
                  return (
                    <tr key={rec.uid} className="hover:bg-slate-50/60">
                      <td className="px-4 py-3">
                        <div className="font-semibold text-[#191919]">{rec.name || 'VirIntern Admin'}</div>
                        <div className="text-slate-500">{rec.email || '—'}</div>
                      </td>
                      <td className="px-4 py-3 font-mono text-[11px] text-slate-600">
                        {rec.uid}
                        {bootstrap && (
                          <span className="ml-2 inline-block px-1.5 py-0.5 rounded bg-blue-50 text-[#0A66C2] font-sans text-[10px] font-bold">
                            BOOTSTRAP
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-3">
                        <span className="font-semibold uppercase text-[10px] px-2 py-0.5 rounded-full bg-slate-100 text-slate-700">
                          {rec.role || 'admin'}
                        </span>
                      </td>
                      <td className="px-4 py-3">
                        <span
                          className={`font-bold uppercase text-[10px] px-2 py-0.5 rounded-full ${
                            isActive ? 'bg-emerald-100 text-[#057642]' : 'bg-amber-100 text-amber-800'
                          }`}
                        >
                          {rec.status || (rec.active ? 'active' : 'inactive')}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-right whitespace-nowrap space-x-1.5">
                        <button
                          type="button"
                          onClick={() => openEdit(rec)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-full border border-[#E0DFDC] text-slate-700 hover:bg-slate-100 cursor-pointer"
                          title="Edit administrator"
                        >
                          <Edit3 className="w-3 h-3" /> Edit
                        </button>
                        {!bootstrap && (
                          <>
                            <button
                              type="button"
                              disabled={saving}
                              onClick={() => handleToggleActive(rec)}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-full border border-amber-200 text-amber-800 hover:bg-amber-50 disabled:opacity-50 cursor-pointer"
                              title={isActive ? 'Deactivate' : 'Reactivate'}
                            >
                              <Power className="w-3 h-3" /> {isActive ? 'Deactivate' : 'Activate'}
                            </button>
                            {confirmDeleteUid === rec.uid ? (
                              <span className="inline-flex items-center gap-1">
                                <button
                                  type="button"
                                  disabled={saving}
                                  onClick={() => handleConfirmDelete(rec.uid)}
                                  className="px-2.5 py-1.5 rounded-full bg-red-600 text-white font-semibold cursor-pointer"
                                >
                                  Confirm
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteUid(null)}
                                  className="px-2 py-1.5 rounded-full border border-[#E0DFDC] text-slate-600 cursor-pointer"
                                >
                                  Cancel
                                </button>
                              </span>
                            ) : (
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteUid(rec.uid)}
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-full border border-red-200 text-red-700 hover:bg-red-50 cursor-pointer"
                                title="Remove administrator"
                              >
                                <Trash2 className="w-3 h-3" /> Remove
                              </button>
                            )}
                          </>
                        )}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
