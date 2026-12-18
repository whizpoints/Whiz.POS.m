import { useState, useEffect } from 'react';
import { Plus, Mail, Phone, ShieldCheck } from 'lucide-react';
import { useBranchContext } from '../context/BranchContext';
import StaffModal from '../components/Staff/StaffModal';
import toast from 'react-hot-toast';
import { Trash2, Edit2 } from 'lucide-react';
import { useConfirm } from '../context/ConfirmContext';
import { getCachedData, setCachedData } from '../lib/cache';

export default function Staff() {
  const { confirm } = useConfirm();
  const { activeLocationId } = useBranchContext();
  const validLocation = (!activeLocationId || activeLocationId === 'ALL' || activeLocationId === 'undefined' || activeLocationId === 'null') 
    ? 'ALL' 
    : activeLocationId;
  const cacheKey = `staff_${validLocation}`;
  const [staff, setStaff] = useState<any[]>(() => getCachedData(cacheKey, []));
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [selectedStaff, setSelectedStaff] = useState<any>(null);

  const fetchStaff = async () => {
    try {
      setIsRefreshing(true);
      const token = localStorage.getItem('whiz-token');
      const API_BASE_URL = import.meta.env.VITE_API_BASE_URL || window.location.origin;
      const query = validLocation === 'ALL' ? '' : `?locationId=${validLocation}`;
      const response = await fetch(`${API_BASE_URL}/api/dashboard/staff${query}`, {
        headers: {
          'Authorization': `Bearer ${token}`
        }
      });
      if (response.ok) {
        const data = await response.json();
        if (data.staff) {
          setStaff(data.staff);
          setCachedData(cacheKey, data.staff);
        }
      }
    } catch (error) {
      console.error('Failed to fetch staff', error);
    } finally {
      setIsRefreshing(false);
    }
  };

  useEffect(() => {
    setStaff(getCachedData(cacheKey, []));
    fetchStaff();
  }, [validLocation, cacheKey]);
  const handleDelete = async (id: string) => {
    const confirmed = await confirm({
      title: 'Confirm Action',
      message: 'Are you sure you want to delete this staff member?'
    });
    if (!confirmed) return;
    try {
      const token = localStorage.getItem('whiz-token');
      const API_BASE_URL = import.meta.env.VITE_API_BASE_URL || window.location.origin;
      const res = await fetch(`${API_BASE_URL}/api/users/${id}`, {
        method: 'DELETE',
        headers: { 'Authorization': `Bearer ${token}` }
      });
      if (res.ok) {
        toast.success('Staff deleted successfully');
        fetchStaff();
      } else {
        toast.error('Failed to delete staff');
      }
    } catch (err) {
      toast.error('Network error');
    }
  };

  const handleEdit = (employee: any) => {
    setSelectedStaff(employee);
    setIsModalOpen(true);
  };

  const handleNew = () => {
    setSelectedStaff(null);
    setIsModalOpen(true);
  };

  return (
    <div className="space-y-6 p-6 animate-in fade-in">
      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
        <div>
          <h1 className="text-2xl font-bold font-heading text-[color:var(--text-primary)]">Staff & Permissions</h1>
          <p className="text-[color:var(--text-secondary)]">Manage cashier accounts, roles, and access control.</p>
        </div>
        <button onClick={handleNew} className="btn btn-primary">
          <Plus className="w-4 h-4" /> Add Staff Member
        </button>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-5">
        {staff.length === 0 ? (
          <div className="col-span-full text-center py-10 text-[color:var(--text-muted)] glass-panel rounded-2xl">
            {isRefreshing ? 'Fetching latest staff...' : 'No staff members found'}
          </div>
        ) : (
          staff.map((employee) => (
          <div key={employee.id} className="glass-card p-5 space-y-4 min-w-0 overflow-hidden">
            <div className="flex justify-between items-start gap-3 min-w-0">
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-12 h-12 rounded-2xl bg-[color:var(--accent-primary-soft)] flex items-center justify-center text-[color:var(--accent-primary)] font-bold text-lg shrink-0">
                  {(employee.name || '?').charAt(0).toUpperCase()}
                </div>
                <div className="min-w-0">
                  <h3 className="font-semibold text-[color:var(--text-primary)] truncate">{employee.name || 'Unnamed staff'}</h3>
                  <p className="text-xs text-[color:var(--text-muted)] truncate" title={employee.id}>{employee.id}</p>
                </div>
              </div>
              <span className={`badge shrink-0 ${(employee.status === 'Active' || !employee.status) ? 'badge-success' : 'badge-muted'}`}>
                {employee.status || 'Active'}
              </span>
            </div>
            
            <div className="space-y-2.5 text-sm text-[color:var(--text-secondary)] min-w-0">
              <div className="flex items-center gap-2 min-w-0">
                <ShieldCheck className="w-4 h-4 text-[color:var(--accent-tertiary)] shrink-0" />
                <span className="font-medium text-[color:var(--accent-tertiary)] truncate">{employee.role || 'Staff'}</span>
              </div>
              <div className="flex items-center gap-2 min-w-0">
                <Mail className="w-4 h-4 text-[color:var(--text-muted)] shrink-0" />
                <span className="truncate block min-w-0" title={employee.email || ''}>{employee.email || 'No email'}</span>
              </div>
              <div className="flex items-center gap-2 min-w-0">
                <Phone className="w-4 h-4 text-[color:var(--text-muted)] shrink-0" />
                <span className="truncate block min-w-0">{employee.phone || 'No phone'}</span>
              </div>
            </div>

            <div className="pt-3 border-t border-[color:var(--border-glass)] flex justify-end gap-2 flex-wrap">
              <button onClick={() => handleEdit(employee)} className="btn btn-secondary btn-sm inline-flex items-center gap-1.5"><Edit2 className="w-4 h-4" /> Edit</button>
              <button onClick={() => handleDelete(employee.id)} className="btn btn-ghost btn-sm text-[color:var(--text-muted)] hover:text-red-500 inline-flex items-center gap-1.5"><Trash2 className="w-4 h-4" /></button>
            </div>
          </div>
          ))
        )}
      </div>

      <StaffModal
        isOpen={isModalOpen}
        onClose={() => setIsModalOpen(false)}
        staff={selectedStaff}
        onComplete={fetchStaff}
      />
    </div>
  );
}


