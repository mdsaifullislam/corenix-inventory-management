import ApprovalsSection from '@/components/admin/ApprovalsSection';

// Combined legacy page (old bookmarks). The menu now splits into
// Purchase Approvals and Transfer Approvals; this page only returns
// the sections the approver is ticked for.
export default function AdminApprovalsPage() {
  return <ApprovalsSection section="all" />;
}
