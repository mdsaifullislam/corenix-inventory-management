import PurchasesPage from '@/app/admin/purchases/page';
export const dynamic = 'force-dynamic';
export default function PartyLedgerReportPage() { return <PurchasesPage initialTab="ledger" ledgerOnly />; }
