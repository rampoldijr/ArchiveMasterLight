import { useState, useMemo, useEffect } from "react";
import {
  BookOpen, Layers, Archive, Search, Eye, Check, Shield, History,
  Settings, Info, HelpCircle, ChevronRight, ChevronDown, Lightbulb,
  Search as SearchIcon, Rocket, ArrowRight, CheckCircle2,
  Database, Palette, FileText, Sparkles
} from "lucide-react";
import {
  HELP_DOCS, GETTING_STARTED_STEPS, FAQ_ITEMS,
  type HelpSection, type GettingStartedStep, type FaqItem
} from "../i18n/helpDocs";
import { type LanguageCode, t } from "../i18n";
import { PageHeader, Button } from "./ui/design";

export type HelpTab = "getting-started" | "docs" | "faq";

interface HelpPageProps {
  language: LanguageCode;
  initialTab?: HelpTab;
  initialTopicId?: string;
  onNavigateTo?: (page: string) => void;
}

const ICON_MAP: Record<string, React.ElementType> = {
  BookOpen,
  Layers,
  Archive,
  Search,
  Eye,
  Check,
  Shield,
  History,
  Settings,
  Info,
  HelpCircle,
  Database,
  Palette,
  FileText,
  Sparkles,
};

export default function HelpPage({
  language = "en",
  initialTab = "docs",
  initialTopicId,
  onNavigateTo,
}: HelpPageProps) {
  const [activeTab, setActiveTab] = useState<HelpTab>(initialTab);

  // Sync initialTab if prop changes
  useEffect(() => {
    if (initialTab) {
      setActiveTab(initialTab);
    }
  }, [initialTab]);

  // Documentation State
  const docSections = useMemo<HelpSection[]>(() => HELP_DOCS[language] || HELP_DOCS.en, [language]);
  const [selectedTopicId, setSelectedTopicId] = useState<string>(
    initialTopicId || docSections[0]?.id || "welcome"
  );
  const [docSearchQuery, setDocSearchQuery] = useState("");

  // Update selected topic if initialTopicId changes
  useEffect(() => {
    if (initialTopicId) {
      setSelectedTopicId(initialTopicId);
      setActiveTab("docs");
    }
  }, [initialTopicId]);

  const filteredDocSections = useMemo(() => {
    if (!docSearchQuery.trim()) return docSections;
    const q = docSearchQuery.toLowerCase();
    return docSections.filter((s) =>
      s.title.toLowerCase().includes(q) ||
      s.summary.toLowerCase().includes(q) ||
      s.content.some((line) => line.toLowerCase().includes(q))
    );
  }, [docSections, docSearchQuery]);

  const activeDocSection = useMemo(() => {
    return docSections.find((s) => s.id === selectedTopicId) || docSections[0];
  }, [docSections, selectedTopicId]);

  const activeDocIndex = docSections.findIndex((s) => s.id === activeDocSection?.id);
  const prevDocSection = activeDocIndex > 0 ? docSections[activeDocIndex - 1] : null;
  const nextDocSection = activeDocIndex < docSections.length - 1 ? docSections[activeDocIndex + 1] : null;

  // Getting Started State
  const gettingStartedSteps = useMemo<GettingStartedStep[]>(
    () => GETTING_STARTED_STEPS[language] || GETTING_STARTED_STEPS.en,
    [language]
  );
  const [activeStepIndex, setActiveStepIndex] = useState(0);
  const currentStep = gettingStartedSteps[activeStepIndex] || gettingStartedSteps[0];

  // FAQ State
  const faqItems = useMemo<FaqItem[]>(() => FAQ_ITEMS[language] || FAQ_ITEMS.en, [language]);
  const [faqCategory, setFaqCategory] = useState<string>("all");
  const [faqSearchQuery, setFaqSearchQuery] = useState("");
  const [expandedFaqIds, setExpandedFaqIds] = useState<Record<string, boolean>>({});

  const toggleFaq = (id: string) => {
    setExpandedFaqIds((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const filteredFaqItems = useMemo(() => {
    return faqItems.filter((item) => {
      const matchesCategory = faqCategory === "all" || item.category === faqCategory;
      if (!matchesCategory) return false;
      if (!faqSearchQuery.trim()) return true;
      const q = faqSearchQuery.toLowerCase();
      return (
        item.question.toLowerCase().includes(q) ||
        item.answer.toLowerCase().includes(q)
      );
    });
  }, [faqItems, faqCategory, faqSearchQuery]);

  // Jump from FAQ to related documentation topic
  const handleJumpToDoc = (docId?: string) => {
    if (docId) {
      setSelectedTopicId(docId);
      setActiveTab("docs");
    }
  };

  // Page Header text based on active tab
  const getHeaderTitle = () => {
    switch (activeTab) {
      case "getting-started":
        return t(language, "gettingStartedTitle");
      case "faq":
        return t(language, "faqTitle");
      case "docs":
      default:
        return t(language, "helpTitle");
    }
  };

  const getHeaderSubtitle = () => {
    switch (activeTab) {
      case "getting-started":
        return t(language, "gettingStartedSubtitle");
      case "faq":
        return t(language, "faqSubtitle");
      case "docs":
      default:
        return t(language, "helpSubtitle");
    }
  };

  return (
    <div className="flex flex-col h-full min-h-0 space-y-4 max-w-[1280px] mx-auto w-full px-6 py-4">
      {/* Top Header with Tab Switcher & Back Button */}
      <PageHeader
        title={getHeaderTitle()}
        description={getHeaderSubtitle()}
        actions={
          <div className="flex items-center gap-3">
            {/* View Mode Navigation Tabs */}
            <div
              role="tablist"
              aria-label="Help Navigation Tabs"
              className="flex items-center gap-1 bg-surface-secondary border border-border-subtle p-1 rounded-lg"
            >
              <button
                role="tab"
                aria-selected={activeTab === "getting-started"}
                onClick={() => setActiveTab("getting-started")}
                className={`flex items-center gap-1.5 px-3 py-1.5 rounded-md text-caption font-medium transition-all ${
                  activeTab === "getting-started"
                    ? "bg-surface text-foreground font-semibold shadow-2xs border border-border"
                    : "text-foreground-muted hover:text-foreground"
                }`}
              >
                <Rocket size={14} className={activeTab === "getting-started" ? "text-accent" : "text-foreground-muted/70"} />
                <span>{t(language, "tabGettingStarted")}</span>
              </button>

              <button
                role="tab"
                aria-selected={activeTab === "docs"}
                onClick={() => setActiveTab("docs")}
                className={`flex items-center gap-1.5 px-3 py-1.5 rounded-md text-caption font-medium transition-all ${
                  activeTab === "docs"
                    ? "bg-surface text-foreground font-semibold shadow-2xs border border-border"
                    : "text-foreground-muted hover:text-foreground"
                }`}
              >
                <BookOpen size={14} className={activeTab === "docs" ? "text-accent" : "text-foreground-muted/70"} />
                <span>{t(language, "tabDocs")}</span>
              </button>

              <button
                role="tab"
                aria-selected={activeTab === "faq"}
                onClick={() => setActiveTab("faq")}
                className={`flex items-center gap-1.5 px-3 py-1.5 rounded-md text-caption font-medium transition-all ${
                  activeTab === "faq"
                    ? "bg-surface text-foreground font-semibold shadow-2xs border border-border"
                    : "text-foreground-muted hover:text-foreground"
                }`}
              >
                <HelpCircle size={14} className={activeTab === "faq" ? "text-accent" : "text-foreground-muted/70"} />
                <span>{t(language, "tabFaq")}</span>
              </button>
            </div>

            {onNavigateTo && (
              <Button
                variant="secondary"
                size="sm"
                onClick={() => onNavigateTo("workspace")}
              >
                ← {t(language, "backToWorkspace")}
              </Button>
            )}
          </div>
        }
      />

      {/* ─────────────────────────────────────────────────────────────────── */}
      {/* 1. GETTING STARTED GUIDE VIEW                                       */}
      {/* ─────────────────────────────────────────────────────────────────── */}
      {activeTab === "getting-started" && (
        <div className="flex-1 min-h-0 grid grid-cols-1 md:grid-cols-12 gap-6 overflow-hidden">
          {/* Steps Stepper Navigation Sidebar */}
          <div className="md:col-span-4 lg:col-span-3 flex flex-col min-h-0 bg-surface border border-border-subtle rounded-xl p-3 shadow-2xs">
            <div className="px-3 py-2 border-b border-border-subtle mb-2">
              <span className="text-[11px] font-mono font-semibold uppercase tracking-wider text-accent">
                {t(language, "gettingStartedTitle")}
              </span>
              <p className="text-[12px] text-foreground-muted mt-0.5">
                Step {activeStepIndex + 1} of {gettingStartedSteps.length}
              </p>
            </div>

            <div className="flex-1 min-h-0 overflow-y-auto space-y-1.5 pr-1" style={{ scrollbarWidth: "thin" }}>
              {gettingStartedSteps.map((stepItem, idx) => {
                const isCurrent = idx === activeStepIndex;
                const isCompleted = idx < activeStepIndex;
                return (
                  <button
                    key={stepItem.id}
                    onClick={() => setActiveStepIndex(idx)}
                    className={`w-full flex items-center justify-between gap-2.5 px-3 py-2.5 rounded-lg text-caption text-left transition-all ${
                      isCurrent
                        ? "bg-surface-secondary text-foreground font-semibold border border-border shadow-2xs"
                        : "text-foreground-muted hover:bg-surface-hover hover:text-foreground border border-transparent"
                    }`}
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <div
                        className={`size-5 rounded-full flex items-center justify-center text-[10px] font-mono font-bold shrink-0 ${
                          isCompleted
                            ? "bg-success/20 text-success border border-success/30"
                            : isCurrent
                            ? "bg-accent text-white"
                            : "bg-surface-secondary text-foreground-muted border border-border-subtle"
                        }`}
                      >
                        {isCompleted ? <Check size={10} /> : stepItem.step}
                      </div>
                      <span className="truncate">{stepItem.title}</span>
                    </div>
                    <ChevronRight
                      size={12}
                      className={`shrink-0 ${isCurrent ? "text-foreground" : "text-transparent group-hover:text-foreground-muted"}`}
                    />
                  </button>
                );
              })}
            </div>
          </div>

          {/* Active Step Content Pane */}
          <div
            className="md:col-span-8 lg:col-span-9 flex flex-col min-h-0 bg-surface border border-border-subtle rounded-xl p-6 overflow-y-auto shadow-2xs"
            style={{ scrollbarWidth: "thin" }}
          >
            {currentStep && (
              <div className="space-y-6 max-w-3xl">
                {/* Header */}
                <div className="border-b border-border-subtle pb-4">
                  <div className="flex items-center gap-2 text-caption text-accent font-medium mb-1">
                    <span className="font-mono font-bold">STEP {currentStep.step}</span>
                    <span>•</span>
                    <span>{gettingStartedSteps.length} Steps Total</span>
                  </div>
                  <h2 className="text-h2 font-bold text-foreground tracking-tight">{currentStep.title}</h2>
                  <p className="mt-1.5 text-body text-foreground-muted leading-relaxed">{currentStep.description}</p>
                </div>

                {/* Key Details */}
                <div className="rounded-lg border border-border-subtle bg-surface-secondary/40 p-4 space-y-2.5">
                  <div className="flex items-center gap-2 text-caption font-semibold text-foreground">
                    <CheckCircle2 size={16} className="text-accent shrink-0" />
                    <span>Key Operations & Guidelines</span>
                  </div>
                  <div className="space-y-2 text-caption text-foreground/90 pl-6">
                    {currentStep.details.map((detail, idx) => (
                      <p key={idx} className="leading-relaxed">
                        {detail}
                      </p>
                    ))}
                  </div>
                </div>

                {/* Pro Tip (if present) */}
                {currentStep.proTip && (
                  <div className="rounded-lg border border-accent/25 bg-accent-subtle/40 p-4 space-y-1.5">
                    <div className="flex items-center gap-2 text-caption font-semibold text-accent">
                      <Lightbulb size={16} />
                      <span>{t(language, "proTip") || "Pro Tip"}</span>
                    </div>
                    <p className="text-caption text-foreground-muted leading-relaxed pl-6">
                      {currentStep.proTip}
                    </p>
                  </div>
                )}

                {/* Step Action (e.g. Open Workspace) */}
                {currentStep.actionLabel && currentStep.actionTarget && onNavigateTo && (
                  <div className="pt-2">
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => onNavigateTo(currentStep.actionTarget!)}
                      className="gap-2"
                    >
                      <span>{currentStep.actionLabel}</span>
                      <ArrowRight size={13} />
                    </Button>
                  </div>
                )}

                {/* Footer Navigation */}
                <div className="pt-6 border-t border-border-subtle flex items-center justify-between gap-4">
                  {activeStepIndex > 0 ? (
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => setActiveStepIndex((prev) => prev - 1)}
                    >
                      ← Previous: {gettingStartedSteps[activeStepIndex - 1]?.title}
                    </Button>
                  ) : (
                    <div />
                  )}

                  {activeStepIndex < gettingStartedSteps.length - 1 ? (
                    <Button
                      variant="primary"
                      size="sm"
                      onClick={() => setActiveStepIndex((prev) => prev + 1)}
                    >
                      Next: {gettingStartedSteps[activeStepIndex + 1]?.title} →
                    </Button>
                  ) : (
                    <Button
                      variant="primary"
                      size="sm"
                      onClick={() => setActiveTab("docs")}
                    >
                      Open Full Documentation →
                    </Button>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ─────────────────────────────────────────────────────────────────── */}
      {/* 2. HELP & DOCUMENTATION VIEW                                        */}
      {/* ─────────────────────────────────────────────────────────────────── */}
      {activeTab === "docs" && (
        <div className="flex-1 min-h-0 grid grid-cols-1 md:grid-cols-12 gap-6 overflow-hidden">
          {/* Help Navigation Sidebar */}
          <div className="md:col-span-4 lg:col-span-3 flex flex-col min-h-0 bg-surface border border-border-subtle rounded-xl p-3 shadow-2xs">
            {/* Search Box */}
            <div className="relative mb-3">
              <SearchIcon size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-foreground-muted/60" />
              <input
                type="text"
                value={docSearchQuery}
                onChange={(e) => setDocSearchQuery(e.target.value)}
                placeholder={t(language, "searchHelpPlaceholder")}
                className="w-full pl-8 pr-3 py-1.5 rounded-lg border border-border-subtle bg-surface-secondary text-caption text-foreground placeholder:text-foreground-muted/50 focus:outline-none focus:border-accent"
              />
            </div>

            {/* Topics List */}
            <div className="flex-1 min-h-0 overflow-y-auto space-y-1 pr-1" style={{ scrollbarWidth: "thin" }}>
              {filteredDocSections.length === 0 ? (
                <div className="py-6 text-center text-caption text-foreground-muted italic">
                  {t(language, "noHelpFound")}
                </div>
              ) : (
                filteredDocSections.map((sec) => {
                  const Icon = ICON_MAP[sec.icon] || BookOpen;
                  const isSelected = sec.id === activeDocSection?.id;
                  return (
                    <button
                      key={sec.id}
                      onClick={() => setSelectedTopicId(sec.id)}
                      className={`w-full flex items-center justify-between gap-2.5 px-3 py-2 rounded-lg text-caption text-left transition-all ${
                        isSelected
                          ? "bg-surface-secondary text-foreground font-semibold border border-border shadow-2xs"
                          : "text-foreground-muted hover:bg-surface-hover hover:text-foreground border border-transparent"
                      }`}
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <Icon
                          size={15}
                          className={isSelected ? "text-accent shrink-0" : "text-foreground-muted/60 shrink-0"}
                        />
                        <span className="truncate">{sec.title}</span>
                      </div>
                      <ChevronRight
                        size={12}
                        className={`shrink-0 transition-transform ${isSelected ? "text-foreground" : "text-transparent group-hover:text-foreground-muted"}`}
                      />
                    </button>
                  );
                })
              )}
            </div>
          </div>

          {/* Active Topic Content Pane */}
          <div
            className="md:col-span-8 lg:col-span-9 flex flex-col min-h-0 bg-surface border border-border-subtle rounded-xl p-6 overflow-y-auto shadow-2xs"
            style={{ scrollbarWidth: "thin" }}
          >
            {activeDocSection ? (
              <div className="space-y-6 max-w-3xl">
                {/* Header */}
                <div className="border-b border-border-subtle pb-4">
                  <div className="flex items-center gap-2 text-caption text-accent font-medium mb-1">
                    <span>ArchiveMaster Guide</span>
                    <span>•</span>
                    <span>v2.5.0</span>
                  </div>
                  <h2 className="text-h2 font-bold text-foreground tracking-tight">{activeDocSection.title}</h2>
                  <p className="mt-1 text-body text-foreground-muted leading-relaxed">{activeDocSection.summary}</p>
                </div>

                {/* Safety Alert (if any) */}
                {activeDocSection.safetyNotes && activeDocSection.safetyNotes.length > 0 && (
                  <div className="rounded-lg border border-success/30 bg-success-subtle/50 p-4 space-y-1.5">
                    <div className="flex items-center gap-2 text-caption font-semibold text-success">
                      <Shield size={16} />
                      <span>{t(language, "safetyGuarantee") || "Safety & Data Integrity Guarantee"}</span>
                    </div>
                    {activeDocSection.safetyNotes.map((note, idx) => (
                      <p key={idx} className="text-caption text-foreground leading-relaxed pl-6">
                        {note}
                      </p>
                    ))}
                  </div>
                )}

                {/* Main Content Paragraphs */}
                <div className="space-y-3.5 text-body text-foreground/90 leading-relaxed font-normal">
                  {activeDocSection.content.map((p, idx) => {
                    if (
                      p.startsWith("•") ||
                      p.startsWith("1.") ||
                      p.startsWith("2.") ||
                      p.startsWith("3.") ||
                      p.startsWith("4.") ||
                      p.startsWith("5.")
                    ) {
                      return (
                        <div key={idx} className="pl-4 py-0.5 border-l-2 border-border-subtle text-caption text-foreground">
                          {p}
                        </div>
                      );
                    }
                    return (
                      <p key={idx} className="text-body">
                        {p}
                      </p>
                    );
                  })}
                </div>

                {/* Tips & Hints (if any) */}
                {activeDocSection.tips && activeDocSection.tips.length > 0 && (
                  <div className="rounded-lg border border-accent/25 bg-accent-subtle/40 p-4 space-y-1.5">
                    <div className="flex items-center gap-2 text-caption font-semibold text-accent">
                      <Lightbulb size={16} />
                      <span>{t(language, "proTip") || "Pro Tip"}</span>
                    </div>
                    {activeDocSection.tips.map((tip, idx) => (
                      <p key={idx} className="text-caption text-foreground-muted leading-relaxed pl-6">
                        {tip}
                      </p>
                    ))}
                  </div>
                )}

                {/* Topic Footer & Navigation */}
                <div className="pt-6 border-t border-border-subtle flex items-center justify-between gap-4">
                  {prevDocSection ? (
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => setSelectedTopicId(prevDocSection.id)}
                    >
                      ← {prevDocSection.title}
                    </Button>
                  ) : (
                    <div />
                  )}

                  {nextDocSection ? (
                    <Button
                      variant="primary"
                      size="sm"
                      onClick={() => setSelectedTopicId(nextDocSection.id)}
                    >
                      {nextDocSection.title} →
                    </Button>
                  ) : (
                    <div />
                  )}
                </div>
              </div>
            ) : (
              <div className="py-12 text-center text-body text-foreground-muted">
                {t(language, "noHelpFound")}
              </div>
            )}
          </div>
        </div>
      )}

      {/* ─────────────────────────────────────────────────────────────────── */}
      {/* 3. FREQUENTLY ASKED QUESTIONS (FAQ) VIEW                            */}
      {/* ─────────────────────────────────────────────────────────────────── */}
      {activeTab === "faq" && (
        <div className="flex-1 min-h-0 flex flex-col bg-surface border border-border-subtle rounded-xl p-6 overflow-hidden shadow-2xs">
          {/* Controls Bar: Search & Category Filter Buttons */}
          <div className="flex flex-wrap items-center justify-between gap-4 pb-4 border-b border-border-subtle">
            {/* Category Pills */}
            <div className="flex items-center gap-1.5 text-caption">
              {[
                { id: "all", label: t(language, "allCategories") },
                { id: "general", label: t(language, "categoryGeneral") },
                { id: "duplicates", label: t(language, "categoryDuplicates") },
                { id: "build", label: t(language, "categoryBuild") },
                { id: "safety", label: t(language, "categorySafety") },
              ].map((cat) => (
                <button
                  key={cat.id}
                  onClick={() => setFaqCategory(cat.id)}
                  className={`px-3 py-1.5 rounded-lg text-caption font-medium transition-colors ${
                    faqCategory === cat.id
                      ? "bg-accent/15 text-accent border border-accent/30 font-semibold"
                      : "text-foreground-muted hover:text-foreground border border-transparent hover:bg-surface-hover"
                  }`}
                >
                  {cat.label}
                </button>
              ))}
            </div>

            {/* Search Input */}
            <div className="relative w-72">
              <SearchIcon size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-foreground-muted/60" />
              <input
                type="text"
                value={faqSearchQuery}
                onChange={(e) => setFaqSearchQuery(e.target.value)}
                placeholder={t(language, "searchFaqPlaceholder")}
                className="w-full pl-8 pr-3 py-1.5 rounded-lg border border-border-subtle bg-surface-secondary text-caption text-foreground placeholder:text-foreground-muted/50 focus:outline-none focus:border-accent"
              />
            </div>
          </div>

          {/* Q&A Accordion List */}
          <div className="flex-1 min-h-0 overflow-y-auto space-y-3 pt-4 pr-1" style={{ scrollbarWidth: "thin" }}>
            {filteredFaqItems.length === 0 ? (
              <div className="py-12 text-center text-body text-foreground-muted italic">
                {t(language, "noFaqFound")}
              </div>
            ) : (
              filteredFaqItems.map((item) => {
                const isExpanded = !!expandedFaqIds[item.id];
                return (
                  <div
                    key={item.id}
                    className="border border-border-subtle bg-surface-secondary/30 rounded-lg overflow-hidden transition-all hover:border-accent/40"
                  >
                    <button
                      onClick={() => toggleFaq(item.id)}
                      className="w-full flex items-center justify-between gap-4 p-4 text-left transition-colors hover:bg-surface-secondary/50"
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <span className="size-6 rounded-full bg-accent/10 text-accent border border-accent/20 flex items-center justify-center text-[11px] font-mono font-bold shrink-0">
                          Q
                        </span>
                        <span className="text-body font-semibold text-foreground">
                          {item.question}
                        </span>
                      </div>
                      <ChevronDown
                        size={16}
                        className={`text-foreground-muted shrink-0 transition-transform duration-200 ${
                          isExpanded ? "rotate-180 text-accent" : ""
                        }`}
                      />
                    </button>

                    {isExpanded && (
                      <div className="px-4 pb-4 pt-1 border-t border-border-subtle/50 space-y-3 bg-surface/50">
                        <p className="text-body text-foreground/90 leading-relaxed pl-9">
                          {item.answer}
                        </p>

                        {item.relatedDocId && (
                          <div className="pl-9 pt-1">
                            <button
                              onClick={() => handleJumpToDoc(item.relatedDocId)}
                              className="inline-flex items-center gap-1.5 text-caption font-medium text-accent hover:underline"
                            >
                              <span>Read full documentation on this topic →</span>
                            </button>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>
        </div>
      )}
    </div>
  );
}
