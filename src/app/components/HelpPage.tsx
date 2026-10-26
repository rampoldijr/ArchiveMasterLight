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
  lightEdition?: boolean;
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


const LIGHT_WELCOME_TITLES: Record<LanguageCode, string> = {
  en: "Welcome to ArchiveMaster Light",
  pt: "Bem-vindo ao ArchiveMaster Light",
  es: "Bienvenido a ArchiveMaster Light",
  de: "Willkommen bei ArchiveMaster Light",
  fr: "Bienvenue dans ArchiveMaster Light",
};

const LIGHT_WELCOME_SUMMARIES: Record<LanguageCode, string> = {
  en: "Overview of ArchiveMaster Light 1.0, core concepts, and quick-start workflow.",
  pt: "Visão geral do ArchiveMaster Light 1.0, conceitos fundamentais e fluxo de preparação.",
  es: "Descripción general de ArchiveMaster Light 1.0, conceptos fundamentales y flujo de preparación rápida.",
  de: "Überblick über ArchiveMaster Light 1.0, grundlegende Konzepte und Schnellstart-Workflow.",
  fr: "Présentation d'ArchiveMaster Light 1.0, concepts fondamentaux et flux de préparation rapide.",
};

const LIGHT_HOW_IT_WORKS_TITLES: Record<LanguageCode, string> = {
  en: "How ArchiveMaster Light Works",
  pt: "Como o ArchiveMaster Light Funciona",
  es: "Cómo Funciona ArchiveMaster Light",
  de: "Wie ArchiveMaster Light Funktioniert",
  fr: "Comment Fonctionne ArchiveMaster Light",
};

const LIGHT_ABOUT_TITLES: Record<LanguageCode, string> = {
  en: "About ArchiveMaster Light",
  pt: "Sobre o ArchiveMaster Light",
  es: "Acerca de ArchiveMaster Light",
  de: "Über ArchiveMaster Light",
  fr: "À Propos d'ArchiveMaster Light",
};

const LIGHT_ABOUT_SUMMARIES: Record<LanguageCode, string> = {
  en: "ArchiveMaster Light 1.0 edition information, architecture, and local guarantees.",
  pt: "Informações da edição Light 1.0, arquitetura e garantias locais.",
  es: "Información de la edición Light 1.0, arquitectura y garantías locales.",
  de: "Informationen zur Edition Light 1.0, Architektur und lokale Garantien.",
  fr: "Informations sur l'édition Light 1.0, architecture et garanties locales.",
};

const LIGHT_ABOUT_GUARANTEES: {
  quota: Record<LanguageCode, string>;
  ephemeral: Record<LanguageCode, string>;
  architecture: Record<LanguageCode, string>;
  integrity: Record<LanguageCode, string>;
  local: Record<LanguageCode, string>;
} = {
  quota: {
    en: "• Fixed Quota: Up to 250 GB of source data per project/session.",
    pt: "• Quota Fixa: Até 250 GB de dados de origem por projeto/sessão.",
    es: "• Cuota Fija: Hasta 250 GB de datos de origen por proyecto/sesión.",
    de: "• Feste Quote: Bis zu 250 GB Quelldaten pro Projekt/Sitzung.",
    fr: "• Quota Fixe : Jusqu'à 250 Go de données sources par projet/session.",
  },
  ephemeral: {
    en: "• Ephemeral Execution: In-session pause and resume; no disk checkpoints or post-close resume.",
    pt: "• Execução Efémera: Pause e Resume na mesma sessão; sem persistência ou retoma pós-fecho.",
    es: "• Ejecución Efímera: Pausa y reanudación en la misma sesión; sin persistencia ni reanudación tras el cierre.",
    de: "• Ephemere Ausführung: Pause und Fortsetzen in derselben Sitzung; keine Persistenz oder Wiederaufnahme nach dem Schließen.",
    fr: "• Exécution Éphémère : Pause et reprise au cours de la même session ; pas de persistance ni de reprise après fermeture.",
  },
  architecture: {
    en: "• Core Architecture: Electron 33 + Node.js 24 + React 18 + TypeScript + Tailwind CSS.",
    pt: "• Arquitetura: Electron 33 + Node.js 24 + React 18 + TypeScript + Tailwind CSS.",
    es: "• Arquitectura Principal: Electron 33 + Node.js 24 + React 18 + TypeScript + Tailwind CSS.",
    de: "• Kernarchitektur: Electron 33 + Node.js 24 + React 18 + TypeScript + Tailwind CSS.",
    fr: "• Architecture Principale : Electron 33 + Node.js 24 + React 18 + TypeScript + Tailwind CSS.",
  },
  integrity: {
    en: "• Bit-for-Bit Integrity: Cryptographic SHA-256 verification and strict read-only source confinement.",
    pt: "• Integridade Bit a Bit: Validação criptográfica SHA-256 e proteção estrita de origem em modo somente leitura.",
    es: "• Integridad Bit a Bit: Verificación criptográfica SHA-256 y confinamiento estricto de solo lectura en origen.",
    de: "• Bitgenaue Integrität: Kryptografische SHA-256-Verifikation und strikte Nur-Lese-Quellenbeschränkung.",
    fr: "• Intégrité Bit à Bit : Vérification cryptographique SHA-256 et confinement strict de la source en lecture seule.",
  },
  local: {
    en: "• 100% Local Processing: Zero telemetry, zero accounts, zero cloud dependencies.",
    pt: "• Processamento 100% Local: Zero telemetria, sem contas de utilizador ou dependências de nuvem.",
    es: "• Procesamiento 100% Local: Cero telemetría, sin cuentas de usuario ni dependencias en la nube.",
    de: "• 100% Lokale Verarbeitung: Keine Telemetrie, keine Benutzerkonten, keine Cloud-Abhängigkeiten.",
    fr: "• Traitement 100% Local : Zéro télémétrie, aucun compte utilisateur ni dépendance au cloud.",
  },
};

const LIGHT_STEP_QUOTA: Record<LanguageCode, string> = {
  en: "• Light Quota: Allows processing up to 250 GB of source data per project.",
  pt: "• Quota Light: Permite processar até 250 GB de dados de origem por projeto.",
  es: "• Cuota Light: Permite procesar hasta 250 GB de datos de origen por proyecto.",
  de: "• Light-Quote: Ermöglicht die Verarbeitung von bis zu 250 GB Quelldaten pro Projekt.",
  fr: "• Quota Light : Permet de traiter jusqu'à 250 Go de données sources par projet.",
};

const LIGHT_STEP_SESSION: Record<LanguageCode, string> = {
  en: "• Session Controls: Use 'Pause' and 'Resume' within the active session. Closing the application definitively ends the project.",
  pt: "• Controles de Sessão: Use 'Pausar' e 'Retomar' durante a sessão ativa. Fechar o aplicativo encerra definitivamente a operação.",
  es: "• Controles de Sesión: Utilice 'Pausar' y 'Reanudar' durante la sesión activa. Cerrar la aplicación finaliza definitivamente la operación.",
  de: "• Sitzungssteuerung: Verwenden Sie 'Pause' und 'Fortsetzen' in der aktiven Sitzung. Das Schließen der Anwendung beendet den Vorgang endgültig.",
  fr: "• Contrôles de Session : Utilisez 'Pause' et 'Reprendre' pendant la session active. Fermer l'application met fin définitivement à l'opération.",
};

const LIGHT_FAQS: {
  pauseResume: { question: Record<LanguageCode, string>; answer: Record<LanguageCode, string> };
  quota: { question: Record<LanguageCode, string>; answer: Record<LanguageCode, string> };
} = {
  pauseResume: {
    question: {
      en: "How does pause and resume work in ArchiveMaster Light?",
      pt: "Como funciona a pausa e retoma na versão Light?",
      es: "¿Cómo funciona la pausa y reanudación en ArchiveMaster Light?",
      de: "Wie funktionieren Pause und Fortsetzen in ArchiveMaster Light?",
      fr: "Comment fonctionnent la pause et la reprise dans ArchiveMaster Light ?",
    },
    answer: {
      en: "You can pause and resume the build operation at any time during the active session while the app remains open. Because the Light edition is strictly ephemeral, closing the application ends the operation without saving checkpoints or allowing future resumption.",
      pt: "Você pode pausar e retomar a gravação a qualquer momento durante a mesma sessão enquanto o aplicativo estiver aberto. Como a versão Light é estritamente efémera, fechar o aplicativo encerra a operação sem persistência de estado ou retoma posterior.",
      es: "Puede pausar y reanudar la compilación en cualquier momento durante la sesión activa mientras la aplicación permanezca abierta. Dado que la versión Light es estrictamente efímera, cerrar la aplicación finaliza la operación sin guardar puntos de restauración ni permitir la reanudación posterior.",
      de: "Sie können den Erstellungsvorgang während der aktiven Sitzung jederzeit anhalten und fortsetzen, solange die Anwendung geöffnet bleibt. Da die Light-Edition strikt ephemer ist, beendet das Schließen der Anwendung den Vorgang, ohne Kontrollpunkte zu speichern oder eine spätere Wiederaufnahme zu ermöglichen.",
      fr: "Vous pouvez mettre en pause et reprendre la création à tout moment au cours de la session active tant que l'application reste ouverte. L'édition Light étant strictement éphémère, la fermeture de l'application met fin à l'opération sans enregistrer de points de contrôle ni permettre de reprise ultérieure.",
    },
  },
  quota: {
    question: {
      en: "What is the quota limit in ArchiveMaster Light?",
      pt: "Qual é o limite de quota da versão Light?",
      es: "¿Cuál es el límite de cuota en ArchiveMaster Light?",
      de: "Wie hoch ist das Quotenlimit in ArchiveMaster Light?",
      fr: "Quelle est la limite de quota dans ArchiveMaster Light ?",
    },
    answer: {
      en: "ArchiveMaster Light allows processing up to 250 GB (250,000,000,000 bytes) of source data per project/session. The limit applies to the sum of selected source files. Internal metadata and multi-destination replications do not count against the quota.",
      pt: "A versão Light permite processar até 250 GB (250.000.000.000 de bytes) de dados de origem por projeto/sessão. O limite aplica-se à soma dos arquivos de origem selecionados. Metadados e cópias multidestino não consomem quota adicional.",
      es: "ArchiveMaster Light permite procesar hasta 250 GB (250.000.000.000 de bytes) de datos de origen por proyecto/sesión. El límite se aplica a la suma de los archivos de origen seleccionados. Los metadados internos y las réplicas multidestino no consumen cuota adicional.",
      de: "ArchiveMaster Light ermöglicht die Verarbeitung von bis zu 250 GB (250.000.000.000 Bytes) an Quelldaten pro Projekt/Sitzung. Das Limit gilt für die Summe der ausgewählten Quelldateien. Interne Metadaten und Multi-Ziel-Replikationen belasten die Quote nicht zusätzlich.",
      fr: "ArchiveMaster Light permet de traiter jusqu'à 250 Go (250 000 000 000 d'octets) de données sources par projet/session. La limite s'applique à la somme des fichiers sources sélectionnés. Les métadonnées internes et les réplications multi-destinations ne consomment pas de quota supplémentaire.",
    },
  },
};

const LIGHT_HEADER_DOCS_TITLE: Record<LanguageCode, string> = {
  en: "ArchiveMaster Light 1.0 Documentation",
  pt: "Documentação do ArchiveMaster Light 1.0",
  es: "Documentación de ArchiveMaster Light 1.0",
  de: "ArchiveMaster Light 1.0 Dokumentation",
  fr: "Documentation d'ArchiveMaster Light 1.0",
};

const LIGHT_HEADER_SUBTITLES: {
  gettingStarted: Record<LanguageCode, string>;
  faq: Record<LanguageCode, string>;
  docs: Record<LanguageCode, string>;
} = {
  gettingStarted: {
    en: "Step-by-step workflow guide for ArchiveMaster Light 1.0.",
    pt: "Guia passo a passo do fluxo de trabalho do ArchiveMaster Light 1.0.",
    es: "Guía paso a paso del fluxo de trabalho do ArchiveMaster Light 1.0.",
    de: "Schritt-für-Schritt-Anleitung für ArchiveMaster Light 1.0.",
    fr: "Guide de flux de travail étape par étape pour ArchiveMaster Light 1.0.",
  },
  faq: {
    en: "Frequently asked questions for ArchiveMaster Light 1.0.",
    pt: "Perguntas frequentes sobre o ArchiveMaster Light 1.0.",
    es: "Preguntas frecuentes sobre ArchiveMaster Light 1.0.",
    de: "Häufig gestellte Fragen zu ArchiveMaster Light 1.0.",
    fr: "Foire aux questions pour ArchiveMaster Light 1.0.",
  },
  docs: {
    en: "Comprehensive reference for ArchiveMaster Light 1.0: single-session optical prep, safety guarantees, and 250 GB quota.",
    pt: "Referência completa do ArchiveMaster Light 1.0: preparação óptica em sessão única, garantias de segurança e quota de 250 GB.",
    es: "Referencia completa de ArchiveMaster Light 1.0: preparación óptica en sesión única, garantías de seguridad y cuota de 250 GB.",
    de: "Umfassende Referenz für ArchiveMaster Light 1.0: optische Vorbereitung in einer Einzelsitzung, Sicherheitsgarantien und 250-GB-Quote.",
    fr: "Référence complète d'ArchiveMaster Light 1.0 : préparation optique en session unique, garanties de sécurité et quota de 250 Go.",
  },
};

export default function HelpPage({
  language = "en",
  initialTab = "docs",
  initialTopicId,
  lightEdition = false,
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
  const docSections = useMemo<HelpSection[]>(() => {
    const sections = HELP_DOCS[language] || HELP_DOCS.en;
    if (!lightEdition) return sections;
    const lightAllowedIds = ["welcome", "how-it-works", "safety", "troubleshooting", "about"];
    return sections
      .filter((section) => lightAllowedIds.includes(section.id))
      .map((section) => {
        if (section.id === "welcome") {
          return {
            ...section,
            title: LIGHT_WELCOME_TITLES[language] || LIGHT_WELCOME_TITLES.en,
            summary: LIGHT_WELCOME_SUMMARIES[language] || LIGHT_WELCOME_SUMMARIES.en,
            content: section.content
              .filter((line) => !line.toLowerCase().includes("ctrl+4") && !line.toLowerCase().includes("ctrl+7") && !line.toLowerCase().includes("global search") && !line.toLowerCase().includes("busca global"))
              .map((line) => {
                if (line.includes("ArchiveMaster is an authoritative")) {
                  return "ArchiveMaster Light 1.0 is an authoritative desktop tool designed to organize, verify, and prepare mixed file collections into structured folder sets optimized for optical media (DVD, Blu-ray, M-Disc) and storage drives in a single session.";
                }
                if (line.includes("O ArchiveMaster é uma aplicação")) {
                  return "O ArchiveMaster Light 1.0 é uma aplicação desktop autoritativa projetada para organizar, verificar e preparar coleções de arquivos em estruturas multidisco prontas para mídias ópticas (DVD, Blu-ray, M-Disc) em sessão única.";
                }
                if (line.includes("ArchiveMaster es una herramienta")) {
                  return "ArchiveMaster Light 1.0 es una herramienta de escritorio autoritativa diseñada para organizar, verificar y preparar colecciones de archivos mixtos en conjuntos de carpetas multidisco optimizados para medios ópticos (DVD, Blu-ray, M-Disc) en una sola sesión.";
                }
                if (line.includes("ArchiveMaster ist eine maßgebliche")) {
                  return "ArchiveMaster Light 1.0 ist eine maßgebliche Desktop-Anwendung zum Organisieren, Überprüfen und Vorbereiten gemischter Dateisammlungen in strukturierte Disc-Sets für optische Medien (DVD, Blu-ray, M-Disc) in einer Einzelsitzung.";
                }
                if (line.includes("ArchiveMaster est un outil")) {
                  return "ArchiveMaster Light 1.0 est un outil de bureau faisant autorité conçu pour organiser, vérifier et préparer des collections de fichiers mixtes dans des dossiers multi-disques optimisés pour les supports optiques (DVD, Blu-ray, M-Disc) en une session unique.";
                }
                return line;
              }),
            tips: section.tips?.filter((tip) => !tip.toLowerCase().includes("ctrl+s")),
          };
        }
        if (section.id === "how-it-works") {
          return {
            ...section,
            title: LIGHT_HOW_IT_WORKS_TITLES[language] || LIGHT_HOW_IT_WORKS_TITLES.en,
            content: section.content
              .filter((_, index) => index !== 4), // filter out database/catalog index line
          };
        }
        if (section.id === "safety") {
          return {
            ...section,
            content: section.content.filter((line) => !line.toLowerCase().includes("global search") && !line.toLowerCase().includes("busca global") && !line.toLowerCase().includes("desregistro")),
          };
        }
        if (section.id === "troubleshooting") {
          return {
            ...section,
            content: section.content.filter((line) => !line.toLowerCase().includes("global search") && !line.toLowerCase().includes("busca global") && !line.toLowerCase().includes("ctrl+6") && !line.toLowerCase().includes("ctrl+o")),
          };
        }
        if (section.id === "about") {
          return {
            ...section,
            title: LIGHT_ABOUT_TITLES[language] || LIGHT_ABOUT_TITLES.en,
            summary: LIGHT_ABOUT_SUMMARIES[language] || LIGHT_ABOUT_SUMMARIES.en,
            content: [
              "ArchiveMaster Light 1.0",
              LIGHT_ABOUT_GUARANTEES.quota[language] || LIGHT_ABOUT_GUARANTEES.quota.en,
              LIGHT_ABOUT_GUARANTEES.ephemeral[language] || LIGHT_ABOUT_GUARANTEES.ephemeral.en,
              LIGHT_ABOUT_GUARANTEES.architecture[language] || LIGHT_ABOUT_GUARANTEES.architecture.en,
              LIGHT_ABOUT_GUARANTEES.integrity[language] || LIGHT_ABOUT_GUARANTEES.integrity.en,
              LIGHT_ABOUT_GUARANTEES.local[language] || LIGHT_ABOUT_GUARANTEES.local.en,
            ],
          };
        }
        return section;
      });
  }, [language, lightEdition]);
  const [selectedTopicId, setSelectedTopicId] = useState<string>(
    initialTopicId || (lightEdition ? "welcome" : docSections[0]?.id || "welcome")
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
  const gettingStartedSteps = useMemo<GettingStartedStep[]>(() => {
    const steps = GETTING_STARTED_STEPS[language] || GETTING_STARTED_STEPS.en;
    if (!lightEdition) return steps;
    return steps
      .filter((step) => ["overview", "configure-project", "select-folders", "scan-review", "execute-build"].includes(step.id))
      .map((step, index) => {
        let details = step.details;
        if (step.id === "execute-build") {
          details = details
            .filter((_, detailIndex) => detailIndex !== 2)
            .map((d) => d);
          details.push(LIGHT_STEP_SESSION[language] || LIGHT_STEP_SESSION.en);
        } else if (step.id === "configure-project") {
          details = details
            .filter((_, detailIndex) => detailIndex !== 1)
            .map((d) => d);
          details.push(LIGHT_STEP_QUOTA[language] || LIGHT_STEP_QUOTA.en);
        }
        return {
          ...step,
          step: index + 1,
          actionTarget: step.actionTarget === "workspace" ? "workspace" : undefined,
          actionLabel: step.actionTarget === "workspace" ? step.actionLabel : undefined,
          details,
          proTip: undefined,
        };
      });
  }, [language, lightEdition]);
  const [activeStepIndex, setActiveStepIndex] = useState(0);
  const currentStep = gettingStartedSteps[activeStepIndex] || gettingStartedSteps[0];

  // FAQ State
  const faqItems = useMemo<FaqItem[]>(() => {
    const items = FAQ_ITEMS[language] || FAQ_ITEMS.en;
    if (!lightEdition) return items;
    const lightFaqIds = new Set([
      "faq-readonly",
      "faq-multidest",
      "faq-oversized-files",
      "faq-dest-exhaustion",
    ]);
    const filtered = items.filter((item) => lightFaqIds.has(item.id));
    const lightSpecificFaqs: FaqItem[] = [
      {
        id: "faq-light-pause-resume",
        category: "build",
        question: LIGHT_FAQS.pauseResume.question[language] || LIGHT_FAQS.pauseResume.question.en,
        answer: LIGHT_FAQS.pauseResume.answer[language] || LIGHT_FAQS.pauseResume.answer.en,
        relatedDocId: "how-it-works",
      },
      {
        id: "faq-light-quota",
        category: "general",
        question: LIGHT_FAQS.quota.question[language] || LIGHT_FAQS.quota.question.en,
        answer: LIGHT_FAQS.quota.answer[language] || LIGHT_FAQS.quota.answer.en,
        relatedDocId: "how-it-works",
      },
    ];
    return [...filtered, ...lightSpecificFaqs];
  }, [language, lightEdition]);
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
        return lightEdition ? (LIGHT_HEADER_DOCS_TITLE[language] || LIGHT_HEADER_DOCS_TITLE.en) : t(language, "helpTitle");
    }
  };

  const getHeaderSubtitle = () => {
    switch (activeTab) {
      case "getting-started":
        return lightEdition
          ? (LIGHT_HEADER_SUBTITLES.gettingStarted[language] || LIGHT_HEADER_SUBTITLES.gettingStarted.en)
          : t(language, "gettingStartedSubtitle");
      case "faq":
        return lightEdition
          ? (LIGHT_HEADER_SUBTITLES.faq[language] || LIGHT_HEADER_SUBTITLES.faq.en)
          : t(language, "faqSubtitle");
      case "docs":
      default:
        return lightEdition
          ? (LIGHT_HEADER_SUBTITLES.docs[language] || LIGHT_HEADER_SUBTITLES.docs.en)
          : t(language, "helpSubtitle");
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
                    <span>{lightEdition ? "ArchiveMaster Light Guide" : "ArchiveMaster Guide"}</span>
                    <span>•</span>
                    <span>{lightEdition ? "1.0" : "v2.5.0"}</span>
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
                { id: "build", label: t(language, "categoryBuild") },
                { id: "safety", label: t(language, "categorySafety") },
                ...(!lightEdition ? [{ id: "duplicates", label: t(language, "categoryDuplicates") }] : []),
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
