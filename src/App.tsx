import React, { useState } from 'react';
import { AuthProvider } from './context/AuthContext';
import { FinanceProvider } from './context/FinanceContext';
import { PlusProvider } from './context/PlusContext';
import { ToastHost } from './components/ToastHost';
import { PendingMigrationBanner } from './components/PendingMigrationBanner';
import { RecurringEngine } from './components/RecurringEngine';
import { RecurringManagerModal } from './components/modals/RecurringManagerModal';
import { Header } from './components/Header';
import { Navigation, TabKey } from './components/Navigation';
import { OverviewView } from './components/views/OverviewView';
import { LedgerView } from './components/views/LedgerView';
import { MoreHubView } from './components/views/MoreHubView';
import { AssetsView } from './components/views/AssetsView';
import { AIAdvisorView } from './components/views/AIAdvisorView';
import { SettingsView } from './components/views/SettingsView';
import { CategoryManagerView } from './components/views/CategoryManagerView';
import { AddTransactionModal } from './components/modals/AddTransactionModal';
import { TransferModal } from './components/modals/TransferModal';
import { AddAssetModal, AssetCategoryType } from './components/modals/AddAssetModal';
import { GitHubPushModal } from './components/modals/GitHubPushModal';
import { AccountSyncModal } from './components/modals/AccountSyncModal';
import { VoiceTransactionModal, ParsedVoiceTransaction } from './components/modals/VoiceTransactionModal';
import { TripsContactsModal } from './components/modals/TripsContactsModal';
import { ArrowLeft } from 'lucide-react';
import { usePersistentState } from './hooks/usePersistentState';
import { ScrollMemory } from './components/ScrollMemory';

const MainApp: React.FC = () => {
  // Nhớ tab cuối cùng: tải lại trang vẫn ở đúng chỗ đang xem
  const [activeTab, setActiveTab] = usePersistentState<TabKey>('stc.tab', 'home', ['home', 'ledger', 'report', 'more', 'assets', 'ai', 'settings', 'categories']);
  const [isAddModalOpen, setIsAddModalOpen] = useState(false);
  const [addModalInitialDate, setAddModalInitialDate] = useState<string | undefined>(undefined);
  const [scanFiles, setScanFiles] = useState<File[] | null>(null);
  const [voicePrefill, setVoicePrefill] = useState<ParsedVoiceTransaction | null>(null);
  const [isVoiceModalOpen, setIsVoiceModalOpen] = useState(false);
  const [tripsContactsTab, setTripsContactsTab] = useState<'trips' | 'contacts' | null>(null);
  const [assetsInitialSubTab, setAssetsInitialSubTab] = useState<AssetCategoryType | undefined>(undefined);

  const [isTransferModalOpen, setIsTransferModalOpen] = useState(false);
  const [transferInitialToId, setTransferInitialToId] = useState<string | undefined>(undefined);
  const [transferInitialFromId, setTransferInitialFromId] = useState<string | undefined>(undefined);
  const handlePayCard = (cardId: string, fromAccountId?: string) => {
    setTransferInitialToId(cardId);
    setTransferInitialFromId(fromAccountId);
    setIsTransferModalOpen(true);
  };
  const [isGitHubModalOpen, setIsGitHubModalOpen] = useState(false);
  const [isRecurringOpen, setIsRecurringOpen] = useState(false);
  const [isAccountModalOpen, setIsAccountModalOpen] = useState(false);
  const [assetModalCategory, setAssetModalCategory] = useState<AssetCategoryType | null>(null);


  const handleOpenAddAsset = (cat: AssetCategoryType) => {
    setAssetModalCategory(cat);
  };

  const handleOpenAddDefault = () => {
    setVoicePrefill(null);
    setAddModalInitialDate(undefined);
    setIsAddModalOpen(true);
  };

  const handleScanFiles = (files: File[]) => {
    setVoicePrefill(null);
    setAddModalInitialDate(undefined);
    setScanFiles(files);
    setIsAddModalOpen(true);
  };

  const handleOpenAddForDate = (dateStr: string) => {
    setVoicePrefill(null);
    setAddModalInitialDate(dateStr);
    setIsAddModalOpen(true);
  };

  return (
    <div className="min-h-screen bg-[var(--app-canvas-bg,#f8fafc)] dark:bg-[var(--app-canvas-dark-bg,#020617)] text-slate-900 dark:text-slate-100 flex flex-col transition-colors selection:bg-emerald-500 selection:text-white overflow-x-hidden w-full max-w-full">
      <ScrollMemory tab={activeTab} />
      {/* Top sticky header */}
      <Header
        onOpenQuickScan={() => setActiveTab('ai')}
        onOpenQuickAdd={handleOpenAddDefault}
        onOpenSettings={() => setActiveTab('settings')}
        onOpenAccountSync={() => setIsAccountModalOpen(true)}
      />

      {/* Main Content Area */}
      <main className="flex-1 max-w-4xl w-full mx-auto px-3 sm:px-4 pt-4 pb-36 sm:pb-32 overflow-x-hidden">
        {/* Pending local data merge banner when signing in on a second device */}
        <PendingMigrationBanner />

        {/* Back button for sub-views of 'more' */}
        {(activeTab === 'ai' || activeTab === 'settings' || activeTab === 'categories') && (
          <button
            type="button"
            onClick={() => setActiveTab('more')}
            className="mb-3 px-3 py-1.5 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 text-xs font-bold inline-flex items-center gap-1.5 hover:bg-slate-200 dark:hover:bg-slate-700 active:scale-95 transition-all cursor-pointer shadow-xs"
          >
            <ArrowLeft size={14} />
            <span>{activeTab === 'categories' ? 'Khác' : 'Quay lại Khác & Tiện ích'}</span>
          </button>
        )}

        {activeTab === 'home' && (
          <OverviewView
            onNavigateTab={tab => {
              if (tab !== 'assets') setAssetsInitialSubTab(undefined);
              setActiveTab(tab);
            }}
            onOpenAddModal={handleOpenAddDefault}
            onOpenAddForDate={handleOpenAddForDate}
            onOpenVoice={() => setIsVoiceModalOpen(true)}
            onOpenTripsContacts={t => setTripsContactsTab(t)}
            onOpenDebts={() => {
              setAssetsInitialSubTab('debt');
              setActiveTab('assets');
            }}
            onOpenRecurring={() => setIsRecurringOpen(true)}
            onScanFiles={handleScanFiles}
            onPayCard={handlePayCard}
            onOpenGoals={() => {
              setAssetsInitialSubTab('goal');
              setActiveTab('assets');
            }}
            initialSection="overview"
          />
        )}
        {activeTab === 'ledger' && (
          <LedgerView onOpenAddModal={handleOpenAddDefault} onOpenRecurring={() => setIsRecurringOpen(true)} />
        )}
        {activeTab === 'report' && (
          <OverviewView
            onNavigateTab={tab => {
              if (tab !== 'assets') setAssetsInitialSubTab(undefined);
              setActiveTab(tab);
            }}
            onOpenAddModal={handleOpenAddDefault}
            onOpenAddForDate={handleOpenAddForDate}
            onOpenVoice={() => setIsVoiceModalOpen(true)}
            onOpenTripsContacts={t => setTripsContactsTab(t)}
            onOpenDebts={() => {
              setAssetsInitialSubTab('debt');
              setActiveTab('assets');
            }}
            onOpenRecurring={() => setIsRecurringOpen(true)}
            initialSection="report"
          />
        )}
        {activeTab === 'more' && (
          <MoreHubView
            onNavigateSub={sub => setActiveTab(sub)}
            onOpenAddModal={handleOpenAddDefault}
            onOpenGitHubModal={() => setIsGitHubModalOpen(true)}
            onOpenAccountSync={() => setIsAccountModalOpen(true)}
            onOpenRecurring={() => setIsRecurringOpen(true)}
          />
        )}
        {activeTab === 'assets' && (
          <AssetsView
            onOpenAddAsset={handleOpenAddAsset}
            onOpenTransfer={toId => {
              setTransferInitialToId(toId);
              setIsTransferModalOpen(true);
            }}
            initialSubTab={assetsInitialSubTab}
          />
        )}
        {activeTab === 'ai' && <AIAdvisorView />}
        {activeTab === 'categories' && <CategoryManagerView />}
        {activeTab === 'settings' && (
          <SettingsView
            onOpenGitHubModal={() => setIsGitHubModalOpen(true)}
            onOpenAccountSync={() => setIsAccountModalOpen(true)}
          />
        )}
      </main>

      {/* Bottom Tab Navigation */}
      <Navigation
        activeTab={activeTab}
        onTabChange={tab => {
          if (tab !== 'assets') setAssetsInitialSubTab(undefined);
          setActiveTab(tab);
        }}
        onOpenAddModal={handleOpenAddDefault}
      />

      {/* Modals */}
      <AddTransactionModal
        isOpen={isAddModalOpen}
        onClose={() => {
          setIsAddModalOpen(false);
          setVoicePrefill(null);
          setAddModalInitialDate(undefined);
          setScanFiles(null);
        }}
        initialDate={addModalInitialDate}
        initialFiles={scanFiles}
        prefilledData={voicePrefill}
        onOpenVoice={() => setIsVoiceModalOpen(true)}
      />

      <VoiceTransactionModal
        isOpen={isVoiceModalOpen}
        onClose={() => setIsVoiceModalOpen(false)}
        onEditInFullModal={parsed => {
          setVoicePrefill(parsed);
          setIsAddModalOpen(true);
        }}
      />

      <TripsContactsModal
        isOpen={tripsContactsTab !== null}
        onClose={() => setTripsContactsTab(null)}
        initialTab={tripsContactsTab || 'trips'}
      />

      <TransferModal
        isOpen={isTransferModalOpen}
        onClose={() => {
          setIsTransferModalOpen(false);
          setTransferInitialToId(undefined);
          setTransferInitialFromId(undefined);
        }}
        initialToId={transferInitialToId}
        initialFromId={transferInitialFromId}
      />

      <AddAssetModal
        isOpen={assetModalCategory !== null}
        onClose={() => setAssetModalCategory(null)}
        initialCategory={assetModalCategory || 'account'}
      />

      <GitHubPushModal
        isOpen={isGitHubModalOpen}
        onClose={() => setIsGitHubModalOpen(false)}
      />

      <RecurringManagerModal isOpen={isRecurringOpen} onClose={() => setIsRecurringOpen(false)} />

      <AccountSyncModal
        isOpen={isAccountModalOpen}
        onClose={() => setIsAccountModalOpen(false)}
      />
    </div>
  );
};

export default function App() {
  return (
    <AuthProvider>
      <FinanceProvider>
        <PlusProvider>
          <MainApp />
          <RecurringEngine />
          <ToastHost />
        </PlusProvider>
      </FinanceProvider>
    </AuthProvider>
  );
}
