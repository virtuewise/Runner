import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import * as SecureStore from "expo-secure-store";
import { resolveRunnerLocale, type RunnerLocale } from "./locale.ts";
export { RUNNER_LOCALES, RUNNER_LOCALE_LABELS, resolveRunnerLocale } from "./locale.ts";

const translations = {
  en: {
    "home.eyebrow": "THE MOVEMENT NETWORK",
    "home.headline": "REAL WORK. REAL STATUS.",
    "home.intro": "Runner connects people, couriers and businesses through verified live services.",
    "home.account": "ACCOUNT ACCESS",
    "home.gateway": "NETWORK GATEWAY",
    "home.readiness": "Service readiness",
    "home.checking": "Checking backend readiness",
    "home.ready": "Backend reports ready",
    "home.unconfigured": "API endpoint not configured",
    "home.unavailable": "Backend unavailable or not ready",
    "home.noMock": "NO MOCK DATA. NO FAKE ACTIVITY.",
    "home.language": "APP LANGUAGE",
    "auth.signIn": "Sign in",
    "auth.signUp": "Create account",
    "auth.fullName": "FULL NAME",
    "auth.email": "EMAIL ADDRESS",
    "auth.password": "PASSWORD",
    "common.continue": "Continue",
    "common.cancel": "Cancel",
  },
  af: {
    "home.eyebrow": "DIE BEWEGINGSNETWERK",
    "home.headline": "REGTE WERK. REGTE STATUS.",
    "home.intro": "Runner verbind mense, koeriers en ondernemings deur geverifieerde regstreekse dienste.",
    "home.account": "REKENTOEGANG",
    "home.gateway": "NETWERKPOORT",
    "home.readiness": "Diensgereedheid",
    "home.checking": "Kontroleer agterkantgereedheid",
    "home.ready": "Agterkantdiens is gereed",
    "home.unconfigured": "API-eindpunt nie opgestel nie",
    "home.unavailable": "Agterkantdiens nie beskikbaar of nie gereed nie",
    "home.noMock": "GEEN NABOOTSINGDATA. GEEN VALSE AKTIWITEIT.",
    "home.language": "PROGRAMTAAL",
    "auth.signIn": "Meld aan",
    "auth.signUp": "Skep rekening",
    "auth.fullName": "VOLLE NAAM",
    "auth.email": "E-POSADRES",
    "auth.password": "WAGWOORD",
    "common.continue": "Gaan voort",
    "common.cancel": "Kanselleer",
  },
  zu: {
    "home.eyebrow": "INETHI YOKUNYAKAZA",
    "home.headline": "UMSEBENZI WANGEMPELA. ISIMO SANGEMPELA.",
    "home.intro": "I-Runner ixhumanisa abantu, izithunywa namabhizinisi ngezinsizakalo eziqinisekisiwe ezisebenzayo.",
    "home.account": "UKUNGENA KU-AKHAWUNTI",
    "home.gateway": "ISANGO LENETHIWEKHI",
    "home.readiness": "Ukulungela kwensizakalo",
    "home.checking": "Kuhlolwa ukulungela kwesistimu",
    "home.ready": "Isistimu ibika ukuthi ilungile",
    "home.unconfigured": "Ikheli le-API alikasethwa",
    "home.unavailable": "Isistimu ayitholakali noma ayikalungi",
    "home.noMock": "AYIKHO IDATHA YOKUZENZISA. AKUKHO OKWENZIWA OKUNGAMANGA.",
    "home.language": "ULIMI LOHLELO",
    "auth.signIn": "Ngena ngemvume",
    "auth.signUp": "Dala i-akhawunti",
    "auth.fullName": "AMAGAMA APHELELE",
    "auth.email": "IKHELI LE-IMEYILI",
    "auth.password": "IPHASIWEDI",
    "common.continue": "Qhubeka",
    "common.cancel": "Khansela",
  },
  xh: {
    "home.eyebrow": "UTHUNGELWANO LOKUHAMBA",
    "home.headline": "UMSEBENZI WOKWENENE. IMEKO YOKWENENE.",
    "home.intro": "I-Runner idibanisa abantu, abathumeli namashishini ngeenkonzo eziqinisekisiweyo ezisebenzayo.",
    "home.account": "UKUFIKELELA KWI-AKHAWUNTI",
    "home.gateway": "ISANGO LOTHUNGELWANO",
    "home.readiness": "Ukulungela kwenkonzo",
    "home.checking": "Kujongwa ukulungela kwenkqubo",
    "home.ready": "Inkqubo ithi ilungile",
    "home.unconfigured": "Idilesi ye-API ayimiselwanga",
    "home.unavailable": "Inkqubo ayifumaneki okanye ayikalungeli",
    "home.noMock": "AKUKHO DATHA YOBUXOKI. AKUKHO MSEBENZI WOBUXOKI.",
    "home.language": "ULWIMI LWENKQUBO",
    "auth.signIn": "Ngena",
    "auth.signUp": "Yenza i-akhawunti",
    "auth.fullName": "IGAMA ELIPHELELEYO",
    "auth.email": "IDILESI YE-IMEYILI",
    "auth.password": "IGAMA LOKUNGENA",
    "common.continue": "Qhubeka",
    "common.cancel": "Rhoxisa",
  },
  st: {
    "home.eyebrow": "MARANG-RANG A MOTSAMAO",
    "home.headline": "MOSEBETSI WA SEBELE. BOEMO BA SEBELE.",
    "home.intro": "Runner e hokahanya batho, baromelli le dikgwebo ka ditshebeletso tse netefaditsweng.",
    "home.account": "HO KENA AKHAONTENG",
    "home.gateway": "KGORO YA MARANG-RANG",
    "home.readiness": "Boitokisetso ba tshebeletso",
    "home.checking": "Ho hlahlojwa boitokisetso ba sistimi",
    "home.ready": "Sistimi e tlaleha hore e lokile",
    "home.unconfigured": "Aterese ya API ha e a hlophiswa",
    "home.unavailable": "Sistimi ha e fumanehe kapa ha e a loka",
    "home.noMock": "HA HO DATA YA BOIKETSETSO. HA HO MOSEBETSI WA BOHATA.",
    "home.language": "PUO YA APP",
    "auth.signIn": "Kena",
    "auth.signUp": "Theha akhaonto",
    "auth.fullName": "LEBITSO LE FELLETSENG",
    "auth.email": "ATERESI YA IMEILE",
    "auth.password": "PHASEWETE",
    "common.continue": "Tswela pele",
    "common.cancel": "Hlakola",
  },
  fr: {
    "home.eyebrow": "LE RÉSEAU DU MOUVEMENT",
    "home.headline": "DU TRAVAIL RÉEL. UN STATUT RÉEL.",
    "home.intro": "Runner relie les personnes, les coursiers et les entreprises grâce à des services vérifiés en direct.",
    "home.account": "ACCÈS AU COMPTE",
    "home.gateway": "PASSERELLE RÉSEAU",
    "home.readiness": "État du service",
    "home.checking": "Vérification du serveur",
    "home.ready": "Le serveur est prêt",
    "home.unconfigured": "Point d’accès API non configuré",
    "home.unavailable": "Serveur indisponible ou non prêt",
    "home.noMock": "AUCUNE DONNÉE FICTIVE. AUCUNE FAUSSE ACTIVITÉ.",
    "home.language": "LANGUE DE L’APPLICATION",
    "auth.signIn": "Se connecter",
    "auth.signUp": "Créer un compte",
    "auth.fullName": "NOM COMPLET",
    "auth.email": "ADRESSE E-MAIL",
    "auth.password": "MOT DE PASSE",
    "common.continue": "Continuer",
    "common.cancel": "Annuler",
  },
  pt: {
    "home.eyebrow": "A REDE EM MOVIMENTO",
    "home.headline": "TRABALHO REAL. ESTADO REAL.",
    "home.intro": "A Runner liga pessoas, estafetas e empresas através de serviços reais e verificados.",
    "home.account": "ACESSO À CONTA",
    "home.gateway": "PORTA DE REDE",
    "home.readiness": "Disponibilidade do serviço",
    "home.checking": "A verificar o servidor",
    "home.ready": "O servidor está pronto",
    "home.unconfigured": "Ponto de acesso da API não configurado",
    "home.unavailable": "Servidor indisponível ou não preparado",
    "home.noMock": "SEM DADOS FICTÍCIOS. SEM ATIVIDADE FALSA.",
    "home.language": "IDIOMA DA APLICAÇÃO",
    "auth.signIn": "Iniciar sessão",
    "auth.signUp": "Criar conta",
    "auth.fullName": "NOME COMPLETO",
    "auth.email": "ENDEREÇO DE E-MAIL",
    "auth.password": "PALAVRA-PASSE",
    "common.continue": "Continuar",
    "common.cancel": "Cancelar",
  },
  es: {
    "home.eyebrow": "LA RED EN MOVIMIENTO",
    "home.headline": "TRABAJO REAL. ESTADO REAL.",
    "home.intro": "Runner conecta a personas, repartidores y empresas mediante servicios reales y verificados.",
    "home.account": "ACCESO A LA CUENTA",
    "home.gateway": "PUERTA DE RED",
    "home.readiness": "Disponibilidad del servicio",
    "home.checking": "Comprobando el servidor",
    "home.ready": "El servidor está listo",
    "home.unconfigured": "Punto de acceso de API sin configurar",
    "home.unavailable": "Servidor no disponible o no preparado",
    "home.noMock": "SIN DATOS SIMULADOS. SIN ACTIVIDAD FALSA.",
    "home.language": "IDIOMA DE LA APLICACIÓN",
    "auth.signIn": "Iniciar sesión",
    "auth.signUp": "Crear cuenta",
    "auth.fullName": "NOMBRE COMPLETO",
    "auth.email": "CORREO ELECTRÓNICO",
    "auth.password": "CONTRASEÑA",
    "common.continue": "Continuar",
    "common.cancel": "Cancelar",
  },
  sw: {
    "home.eyebrow": "MTANDAO WA USAFIRI",
    "home.headline": "KAZI HALISI. HALI HALISI.",
    "home.intro": "Runner inaunganisha watu, wasafirishaji na biashara kupitia huduma halisi zilizothibitishwa.",
    "home.account": "INGIA KWENYE AKAUNTI",
    "home.gateway": "LANGO LA MTANDAO",
    "home.readiness": "Utayari wa huduma",
    "home.checking": "Inakagua utayari wa seva",
    "home.ready": "Seva iko tayari",
    "home.unconfigured": "Anwani ya API haijawekwa",
    "home.unavailable": "Seva haipatikani au haiko tayari",
    "home.noMock": "HAKUNA DATA YA KUIGIZA. HAKUNA SHUGHULI YA UONGO.",
    "home.language": "LUGHA YA PROGRAMU",
    "auth.signIn": "Ingia",
    "auth.signUp": "Fungua akaunti",
    "auth.fullName": "JINA KAMILI",
    "auth.email": "ANWANI YA BARUA PEPE",
    "auth.password": "NENOSIRI",
    "common.continue": "Endelea",
    "common.cancel": "Ghairi",
  },
  ar: {
    "home.eyebrow": "شبكة الحركة",
    "home.headline": "عمل حقيقي. حالة حقيقية.",
    "home.intro": "تربط Runner الأشخاص والمندوبين والشركات عبر خدمات مباشرة تم التحقق منها.",
    "home.account": "الوصول إلى الحساب",
    "home.gateway": "بوابة الشبكة",
    "home.readiness": "جاهزية الخدمة",
    "home.checking": "جارٍ التحقق من جاهزية الخادم",
    "home.ready": "الخادم جاهز",
    "home.unconfigured": "لم يتم إعداد عنوان API",
    "home.unavailable": "الخادم غير متاح أو غير جاهز",
    "home.noMock": "لا بيانات وهمية. لا نشاط مزيف.",
    "home.language": "لغة التطبيق",
    "auth.signIn": "تسجيل الدخول",
    "auth.signUp": "إنشاء حساب",
    "auth.fullName": "الاسم الكامل",
    "auth.email": "عنوان البريد الإلكتروني",
    "auth.password": "كلمة المرور",
    "common.continue": "متابعة",
    "common.cancel": "إلغاء",
  },
  zh: {
    "home.eyebrow": "即时运输网络",
    "home.headline": "真实业务。真实状态。",
    "home.intro": "Runner 通过经过验证的实时服务连接个人、配送员和企业。",
    "home.account": "账户入口",
    "home.gateway": "网络网关",
    "home.readiness": "服务就绪状态",
    "home.checking": "正在检查后端状态",
    "home.ready": "后端已就绪",
    "home.unconfigured": "尚未配置 API 地址",
    "home.unavailable": "后端不可用或尚未就绪",
    "home.noMock": "没有模拟数据。没有虚假活动。",
    "home.language": "应用语言",
    "auth.signIn": "登录",
    "auth.signUp": "创建账户",
    "auth.fullName": "姓名",
    "auth.email": "电子邮箱",
    "auth.password": "密码",
    "common.continue": "继续",
    "common.cancel": "取消",
  },
  hi: {
    "home.eyebrow": "गतिशील नेटवर्क",
    "home.headline": "असली काम। असली स्थिति।",
    "home.intro": "Runner सत्यापित लाइव सेवाओं के माध्यम से लोगों, कूरियर और व्यवसायों को जोड़ता है।",
    "home.account": "खाता प्रवेश",
    "home.gateway": "नेटवर्क गेटवे",
    "home.readiness": "सेवा की तैयारी",
    "home.checking": "बैकएंड की तैयारी जाँची जा रही है",
    "home.ready": "बैकएंड तैयार है",
    "home.unconfigured": "API पता कॉन्फ़िगर नहीं है",
    "home.unavailable": "बैकएंड उपलब्ध नहीं है या तैयार नहीं है",
    "home.noMock": "कोई नकली डेटा नहीं। कोई नकली गतिविधि नहीं।",
    "home.language": "ऐप की भाषा",
    "auth.signIn": "साइन इन करें",
    "auth.signUp": "खाता बनाएँ",
    "auth.fullName": "पूरा नाम",
    "auth.email": "ईमेल पता",
    "auth.password": "पासवर्ड",
    "common.continue": "जारी रखें",
    "common.cancel": "रद्द करें",
  },
} as const;

export type RunnerTranslationKey = keyof typeof translations.en;

export function getRunnerTranslation(locale: RunnerLocale, key: RunnerTranslationKey): string {
  return translations[locale][key] ?? translations.en[key];
}

type RunnerLanguageContextValue = {
  locale: RunnerLocale;
  ready: boolean;
  setLocale: (locale: RunnerLocale) => Promise<void>;
  t: (key: RunnerTranslationKey) => string;
};

const RunnerLanguageContext = createContext<RunnerLanguageContextValue | null>(null);
const STORAGE_KEY = "runner.preferred-locale";

export function RunnerLanguageProvider({ children }: React.PropsWithChildren) {
  const [locale, setLocaleState] = useState<RunnerLocale>("en");
  const [ready, setReady] = useState(false);

  useEffect(() => {
    let active = true;
    void SecureStore.getItemAsync(STORAGE_KEY).then(saved => {
      const detected = resolveRunnerLocale(saved ?? Intl.DateTimeFormat().resolvedOptions().locale);
      if (active) setLocaleState(detected);
    }).catch(() => {
      if (active) setLocaleState(resolveRunnerLocale(Intl.DateTimeFormat().resolvedOptions().locale));
    }).finally(() => {
      if (active) setReady(true);
    });
    return () => { active = false; };
  }, []);

  const setLocale = useCallback(async (next: RunnerLocale) => {
    setLocaleState(next);
    await SecureStore.setItemAsync(STORAGE_KEY, next).catch(() => undefined);
  }, []);

  const t = useCallback((key: RunnerTranslationKey) => getRunnerTranslation(locale, key), [locale]);
  const value = useMemo(() => ({ locale, ready, setLocale, t }), [locale, ready, setLocale, t]);

  return <RunnerLanguageContext.Provider value={value}>{children}</RunnerLanguageContext.Provider>;
}

export function useRunnerLanguage(): RunnerLanguageContextValue {
  const context = useContext(RunnerLanguageContext);
  if (!context) throw new Error("RUNNER_LANGUAGE_PROVIDER_MISSING");
  return context;
}
