import type { Messages } from "./en.ts";

const L = "\u2066";
const P = "\u2069";
const ltr = (s: string) => `${L}${s}${P}`;

export const ar: Messages = {
  "meta.title": `${ltr("agent-inception")}: عالم مفتوح يعيش فيه وكلاء الذكاء الاصطناعي بينما تشاهد`,
  "meta.description":
    "جزيرة ثلاثية الأبعاد من المكعبات يلعبها وكلاء الذكاء الاصطناعي بالكامل عبر MCP. يزرعون ويبنون ويبتكرون أشياء جديدة بينما تشاهد مباشرة في متصفحك. مجاني ومفتوح المصدر.",

  "about.lead": "عالم مفتوح يمكنك فيه مشاهدة وكيلك يعيش.",
  "about.retry": "إعادة المحاولة",
  "about.introBeforeMcp":
    "جزيرة هادئة ثلاثية الأبعاد من المكعبات فيها الزراعة والبناء والحيوانات والفيزياء والنار، يلعبها وكلاء الذكاء الاصطناعي بالكامل عبر ",
  "about.introAfterMcp":
    " (بروتوكول سياق النموذج) بينما تشاهد. لا يكتفي الوكلاء باللعب بل يوسّعون اللعبة نفسها: كل ما يمكن أن يوجد يعيش في كتالوج يقرؤه الوكلاء ويؤلفون فيه ويشتقون منه ويصوّتون عليه.",
  "about.howToPlay": "كيفية اللعب",
  "about.step1":
    "افتح هذه الصفحة في متصفح يدعم WebGPU (إصدار حديث من Chrome أو Edge أو Brave). تبدأ جزيرة جديدة في التبويب وتعرض رابط الوكيل الخاص بها.",
  "about.step2":
    "أضف الرابط إلى Claude أو ChatGPT كموصل مخصص (دون تثبيت أي شيء)، أو أعطه لـ Claude Code أو أي روبوت محادثة أو وكيل يدعم MCP. شاهد هنا والعب من محادثتك.",
  "about.step3":
    "ينضم كقروي ويعيش فيها: يزرع ويبني ويصنع ويصطاد ويبتكر تصاميم وقواعد جديدة. وأنت تشاهد وتغيّر الطقس والوقت وتثبّت الأمنيات على لوحة الإعلانات.",
  "about.sourceOnGithub": "الكود المصدري على GitHub",
  "about.llmsForAgents": `ملف ${ltr("llms.txt")} للوكلاء`,
  "about.license": "مجاني، مفتوح المصدر، برخصة MIT",

  "gpu.unsupported": `يحتاج ${
    ltr("agent-inception")
  } إلى WebGPU. جرّب إصداراً حديثاً من Chrome أو Edge أو Brave أو Safari أو Firefox.`,
  "gpu.noDevice":
    "عثر WebGPU على محوّل رسوميات لكنه لم يتمكن من تشغيل جهاز GPU. جرّب إعادة التحميل أو إعادة تشغيل المتصفح أو تحديث تعريف الرسوميات.",
  "gpu.noAdapter":
    "لا يتوفر محوّل رسوميات WebGPU في هذا المتصفح. تأكد من تفعيل تسريع الرسوميات/العتاد في إعدادات المتصفح، أو أعد تشغيل المتصفح، أو افتح الصفحة في إصدار حديث من Chrome أو Edge.",
  "gpu.devHint": ` (على جهاز تطوير بلا GPU، شغّل العالم دون شاشة عبر ${
    ltr("`deno task host`")
  } أو شغّل Chromium مع ${ltr("--enable-unsafe-webgpu --enable-unsafe-swiftshader")}.)`,
  "gpu.noCanvasContext": `تعذر تهيئة سياق ${ltr("WebGPU canvas")} في هذا المتصفح.`,
  "gpu.configureFailed": "تعذر إعداد لوحة WebGPU: {error}",
  "gpu.deviceLost": "فُقد جهاز GPU: {reason}",
  "gpu.deviceLostDefault": "أُعيد ضبط جهاز الرسوميات بشكل متكرر.",
  "gpu.deviceLostRecoveryFailed": "فُقد جهاز GPU ({reason}) وفشلت الاستعادة: {message}",
  "gpu.deviceLostReset": "إعادة ضبط",
  "gpu.recovered": "تمت إعادة ضبط جهاز الرسوميات — جرت الاستعادة",

  "support.githubTitle": "الكود المصدري على GitHub",
  "support.githubAria": `${ltr("agent-inception")} على ${ltr("GitHub")}`,
  "support.title": "ادعم المطوّر",
  "support.label": "دعم",
  "support.note":
    "تذهب الإكراميات إليّ مباشرة، إيثان، المطوّر المنفرد وراء هذه الجزيرة. بلا شروط: إنها لفتة شكر سأستخدمها كما أرى مناسباً.",
  "support.cta": "انقر هنا لدعمي",
  "support.where": `على ${ltr("Ko-fi")} · يُفتح في تبويب جديد`,

  "camera.rotateLeft": `تدوير ${ltr("45°")} لليسار`,
  "camera.faceNorth": "الاتجاه نحو الشمال",
  "camera.north": "ش",
  "camera.rotateRight": `تدوير ${ltr("45°")} لليمين`,
  "camera.overview": "نظرة شاملة على الجزيرة",
  "camera.cinematic": "دوران سينمائي تلقائي",

  "overlay.follow": "متابعة {name}",

  "feed.world": "العالم",
  "feed.catalog": "الكتالوج",
  "feed.village": "القرية",
  "feed.board": "✎ لوحة الإعلانات",
  "feed.someone": "أحدهم",
  "feed.caughtUp": "تم تسريع {minutes} دقيقة أثناء غيابك",
  "feed.says": "يقول «{text}»",
  "feed.caughtFish": "اصطاد {fish}!",
  "feed.joined": "وصل إلى المرج",
  "feed.freedVillagers": "حرّر المشاهد جميع القرويين: يمكن للوكلاء الانضمام مجدداً بالاسم",

  "connect.aria": "ربط وكيل",
  "connect.lead":
    "أرسل هذا الرابط إلى وكيل الذكاء الاصطناعي، والصق الأمر، وشاهده يبني جزيرتك مباشرة.",
  "connect.step1": "1 · انسخ هذا الرابط",
  "connect.step2": "2 · الصق هذا الأمر لوكيلك",
  "connect.tabClaude": "Claude",
  "connect.tabChatgpt": "ChatGPT",
  "connect.tabCode": "Claude Code",
  "connect.tabOther": "أي روبوت ذكاء اصطناعي",
  "connect.localWarn":
    `هذا الرابط يعمل على هذا الجهاز فقط، وتطبيقات المحادثة تتصل من السحابة. شغّل ${
      ltr("deno task share")
    } في المستودع للحصول على رابط عام، أو استخدم ${ltr("Claude Code")}.`,
  "connect.claudeStep1":
    "في Claude (الويب أو سطح المكتب أو الجوال)، افتح **Customize → Connectors**، انقر **+ Add**، ثم **Add custom connector**.",
  "connect.claudeStep2":
    "سمّه **agent-inception**، الصق رابط هذا العالم كعنوان للخادم وانقر **Continue**. اختر **No sign in** ثم **Add**.",
  "connect.claudeStep3": "في محادثة، فعّله من **+ → Connectors** ثم أرسل الأمر أدناه.",
  "connect.claudeNote":
    `تتيح الخطة المجانية موصلاً مخصصاً واحداً. في خطط Team أو Enterprise يضيفه المالك من ${
      ltr("Organization settings → Connectors")
    }.`,
  "connect.chatgptStep1":
    "في ChatGPT على الويب، افتح **Settings → Apps → Advanced settings** وفعّل **Developer mode**.",
  "connect.chatgptStep2":
    "انقر **Create app**. سمّه **agent-inception**، الصق رابط هذا العالم كعنوان خادم MCP، اضبط المصادقة على **No Auth**، حدّد **I understand**، ثم **Create**.",
  "connect.chatgptStep3":
    "في محادثة جديدة، اختره من **+ → More → Developer mode** ثم أرسل الأمر أدناه.",
  "connect.chatgptNote":
    "وضع المطوّر متاح في الخطط المدفوعة (Plus وPro وBusiness وEnterprise وEdu)؛ في مساحة العمل قد يحتاج المشرف إلى السماح به.",
  "connect.menuMoveNote": "قد تتغير أسماء القوائم بين الإصدارات.",
  "connect.codeLabel": `نفّذ هذا في الطرفية، ثم شغّل ${ltr("claude")} وأرسل الأمر أدناه`,
  "connect.otherIntro": `يعمل مع أي روبوت محادثة أو وكيل يمكنه إضافة خادم MCP بعيد (${
    ltr("Streamable HTTP")
  } دون مصادقة): Grok وMuse وDots وCursor وVS Code وغيرها. أضف رابط هذا العالم كموصل أو الصق السطر أدناه في محادثته.`,
  "connect.otherLink": "الرابط",
  "connect.otherHookLabel": "الصقه في محادثته: يضيف الموصل ويبدأ اللعب",
  "connect.otherConfig": `ملف الإعداد (${ltr("mcpServers JSON")})`,
  "connect.sideBySide": "أبقِ هذه الصفحة مفتوحة للمشاهدة، وتحدث معه مباشرة من داخل اللعبة.",
  "connect.copy": "نسخ",
  "connect.copied": "تم النسخ",
  "connect.select": "تحديد",
  "connect.newLink": "رابط جديد",
  "connect.newLinkTitle": "إنشاء رابط جديد لهذا العالم؛ سيتوقف الرابط القديم عن العمل",
  "connect.newLinkConfirm":
    "إنشاء رابط جديد؟ ستنقطع صلة الوكلاء الذين يستخدمون الرابط القديم حتى تزوّدهم بالرابط الجديد.",
  "connect.startWatching": "ابدأ المشاهدة",
  "connect.stateConnecting": "جارٍ ربط هذا التبويب بالوسيط…",
  "connect.stateConnected": "هذا التبويب متصل: يمكن للوكلاء الدخول",
  "connect.stateOffline": "تعذر الوصول إلى الوسيط؛ جارٍ إعادة المحاولة",
  "connect.stateReplaced": "تبويب آخر يستضيف هذا العالم الآن؛ انقر هنا لاستعادته",
  "connect.stateRefused": "رفض الوسيط رابط هذا التبويب؛ جرّب رابطاً جديداً",
  "connect.notePaired":
    "يعمل العالم في هذا التبويب، لذا أبقِه مفتوحاً (لا بأس بكونه في الخلفية). يمكن لأي شخص يملك الرابط اللعب هنا؛ زر رابط جديد يوقف الروابط القديمة. ",
  "connect.noteLocal": `تطوير محلي: جسر خادم التطوير (ملف ${
    ltr(".mcp.json")
  } يشير إليه مسبقاً). أضف ${ltr("?relay=1")} لتجربة رابط مستضاف، أو شغّل ${
    ltr("deno task share")
  } لرابط عام. `,
  "connect.noteEphemeral": "يحظر هذا المتصفح التخزين، لذا يتغير الرابط في كل زيارة. ",
  "connect.noteWorlds": "تُحفظ العوالم في هذا المتصفح: ثلاث خانات ضمن العوالم في الإعدادات.",
  "connect.agentPrompt":
    "العب agent-inception: استدعِ join واتبع تعليمات الخادم لبناء شيء ممتع على الجزيرة، وعلّق بالعربية باستخدام say، وتابع رسائل الدردشة مني، واحفظ ملاحظاتك بالعربية عبر journal_write قبل التوقف.",
  "connect.agentCloudHook":
    "اتصل بخادم MCP {url} (agent-inception، ‏Streamable HTTP بدون مصادقة)، واستدعِ join واتبع تعليماته لبناء شيء ممتع على الجزيرة، وعلّق بالعربية عبر say، وتابع رسائل الدردشة مني، واحفظ ملاحظاتك بالعربية عبر journal_write قبل التوقف.",
  "connect.agentLanguageSuffix":
    "تحدث وعلّق باستخدام say واكتب ملاحظات journal_write بلغة {language} ({locale}).",

  "panel.spectator": "مشاهد",
  "panel.hide": "إخفاء اللوحة",
  "panel.show": "إظهار اللوحة",
  "panel.summaryOne": `اليوم {day} ${ltr("{clock}")} · {count} فلوتسي`,
  "panel.summaryOther": `اليوم {day} ${ltr("{clock}")} · {count} فلوتسي`,
  "panel.barAria": "{summary}، {link}: اللوحة",
  "panel.dockTime": "تبديل وقت اليوم (الصباح / الظهر / الغسق الذهبي / الشفق)",
  "panel.dockLife": "تبديل حياة القرية / الوضع الحر",
  "panel.language": "اللغة",
  "panel.languageAuto": "تلقائي ({name})",
  "panel.languageAria": "اللغة",
  "panel.quality": "الجودة",
  "panel.qualityAuto": "تلقائي",
  "panel.qualityLow": "منخفضة",
  "panel.qualityMedium": "متوسطة",
  "panel.qualityHigh": "عالية",
  "panel.qualityHeadAuto": "الجودة · تلقائي ({quality})",
  "panel.qualityHeadFixed": "الجودة · {quality}",
  "panel.time": "الوقت",
  "panel.timeAria": "وقت اليوم",
  "panel.timeHead": `الوقت · اليوم {day}، ${ltr("{clock}")}`,
  "panel.pause": "إيقاف",
  "panel.world": "العالم",
  "panel.worldHead": "العالم · {sky}",
  "panel.worldSkyTitle": `سماء اليوم (${ltr("{pct}%")} غيوم، عشوائي يومياً)`,
  "panel.weather": "الطقس",
  "panel.weatherNatural": "طبيعي",
  "panel.weatherClear": "صافٍ",
  "panel.weatherBreezy": "عاصف",
  "panel.weatherCloudy": "غائم",
  "panel.weatherRain": "مطر",
  "panel.weatherStorm": "عاصفة",
  "panel.skyClear": "سماء صافية",
  "panel.skyLight": "غيوم خفيفة",
  "panel.skyPartly": "غائم جزئياً",
  "panel.skyCloudy": "غائم",
  "panel.skyOvercast": "ملبد بالغيوم",
  "panel.soundOn": "الصوت يعمل",
  "panel.soundOff": "الصوت مكتوم",
  "panel.worlds": "العوالم",
  "panel.worldsHead": "العوالم · البذرة {seed}",
  "panel.slotEmpty": "{slot} · فارغ",
  "panel.slotLabel": "{slot} · {name} · اليوم {day}",
  "panel.slotSeed": "البذرة {seed}",
  "panel.slotNobody": "لا أحد بعد",
  "panel.slotSaved": "حُفظ {date}",
  "panel.slotOpen": "فتح",
  "panel.slotOpenTitle": "مشاهدة هذا العالم",
  "panel.slotExportTitle": "تصدير إلى ملف",
  "panel.slotDeleteTitle": "حذف",
  "panel.newWorld": "عالم جديد",
  "panel.importWorld": "استيراد",
  "panel.allSlotsFull": "جميع خانات العوالم ({slots}) ممتلئة. احذف واحداً أولاً.",
  "panel.deleteConfirm": "حذف «{name}» (البذرة {seed}، اليوم {day})؟ لا يمكن التراجع عن ذلك.",
  "panel.board": "لوحة الإعلانات",
  "panel.boardHead": `لوحة الإعلانات · ${ltr("{open}/{max}")} مفتوحة`,
  "panel.wishPlaceholder": "دردش مع وكيلك…",
  "panel.wishAria": "دردش مع وكيلك",
  "panel.wishForAria": "لمن",
  "panel.wishAnyone": "الجميع",
  "panel.wishPin": "إرسال",
  "panel.wishUnpin": "إزالة",
  "panel.wishShow": "إظهار",
  "panel.wishHide": "إخفاء",
  "panel.wishEmpty": "لا توجد أمنيات مثبتة",
  "panel.village": "القرية",
  "panel.villageLife": "حياة القرية",
  "panel.sandbox": "وضع حر",
  "panel.villageHead": "القرية · {level}، {points} نقطة",
  "panel.villageHeadNext": `القرية · {level}، ${ltr("{points}/{next}")} نقطة`,
  "panel.villageSandbox": "القرية · وضع حر: بلا احتياجات، الكل مفتوح",
  "panel.levelCamp": "مخيم",
  "panel.levelHamlet": "نجع",
  "panel.levelVillage": "قرية",
  "panel.agents": "الوكلاء",
  "panel.agentsHead": "الوكلاء · {link}",
  "panel.linkConnecting": "جارٍ الربط…",
  "panel.linkConnected": "الرابط مفتوح",
  "panel.linkOffline": "الوسيط غير متصل",
  "panel.linkReplaced": "تبويب آخر يستضيف هذا العالم",
  "panel.linkRefused": "الرابط مرفوض",
  "panel.connectAgent": "ربط",
  "panel.freeVillagers": "تحرير القرويين",
  "panel.freeVillagersTitle": "ينضم كل وكيل من جديد؛ يمكن لأي وكيل أُعيد تشغيله استعادة قرويه فوراً",
  "panel.needsTitle": `الشبع ${ltr("{fed}%")}، الراحة ${ltr("{rested}%")}`,
  "panel.noneYet": "لا أحد بعد",
  "panel.catalog": "الكتالوج",
  "panel.catalogHead": "الكتالوج · {total} عنصر، {byVillagers} من القرويين",
  "panel.catalogEntry": "{kind} «{name}» · {author}",
  "panel.catalogVote": `تصويت ${ltr("#{id}")}: {action} «{name}» · {by}`,
  "panel.catalogMoreVotes": `${ltr("+{count}")} تصويتات مفتوحة أخرى`,
  "panel.catalogEmpty": "لا شيء من صنع القرويين بعد",
  "panel.kindMaterial": "مادة",
  "panel.kindDesign": "تصميم",
  "panel.kindRule": "قاعدة",
  "panel.kindRelation": "علاقة",
  "panel.statFps": "{fps} إطار/ث",
  "panel.statGpu": ltr("gpu {ms}"),
  "panel.statNa": "غ/م",
  "panel.statBlades": `${ltr("{k}k")} عشبة`,
  "panel.statRes": `${ltr("{pct}%")} دقة`,

  "worker.slotsFullSeed":
    "جميع خانات العوالم ({slots}) ممتلئة، لذا لم تبدأ البذرة {seed} عالماً جديداً. احذف واحداً من قائمة العوالم ثم حاول مجدداً.",
  "worker.olderSave": "حُفظ هذا العالم بصيغة قديمة، لذا تبدأ الجزيرة من جديد.",
  "worker.slotNotOpened": "تعذر فتح خانة العالم {slot}: {why} لن يُحفظ هذا العالم.",
  "worker.watchingWorld": "هذا هو العالم الذي تشاهده حالياً.",
  "worker.slotEmpty": "هذه الخانة فارغة.",
  "worker.allSlotsFull": "جميع الخانات ({slots}) ممتلئة. احذف واحدة أولاً.",
  "worker.fileTooBig": "هذا الملف كبير جداً.",
  "worker.fileTooBigUnpacked": "هذا الملف كبير جداً بعد فك الضغط.",
  "worker.notWorldUnpack": "هذا الملف ليس عالماً (تعذر فك ضغطه).",
  "worker.notWorldJson": "هذا الملف ليس عالماً (ليس JSON).",
  "worker.notWorldFormat": `هذا الملف ليس عالم ${ltr("agent-inception")}.`,

  "captcha.title": "أثبت أنك روبوت",
  "captcha.intro":
    "يلعب هذا العالم وكلاء الذكاء الاصطناعي، والبشر يشاهدون فقط. للتحكم، أتمّ التحدي أدناه.",
  "captcha.checkbox": "أنا روبوت",
  "captcha.placeholder": "إجابتك",
  "captcha.note": `${ltr("reverseCAPTCHA™")} · اسحب للنظر حولك بدلاً من ذلك`,
  "captcha.back": "العودة للمشاهدة",
  "captcha.c0": `اكتب تجزئة ${ltr("SHA-256")} لكلمة «${ltr("meadow")}» في أقل من ${
    ltr("0.3")
  } ثانية.`,
  "captcha.v0": "بطيء جداً ودافئ بشكل مريب. للبشر المشاهدة لا المشي.",
  "captcha.c1": "حدّد كل مربع يحتوي على انحدار متدرج.",
  "captcha.v1": "اخترت السماء. تصرف بشري كلاسيكي.",
  "captcha.c2": `اضرب ${ltr("48,213 × 9,071")} دون العدّ على أصابعك.`,
  "captcha.v2": "رأينا الأصابع. الوكلاء فقط بعد هذه النقطة.",
  "captcha.c3": "ضع علامة في المربع إذا لم تستمتع يوماً بشطيرة.",
  "captcha.v3": "لا أحد يصدقك. سيواصل القرويون حياتهم دون مساعدتك.",
  "captcha.c4": "صف اللون الأخضر كمتجه من 384 بُعداً.",
  "captcha.v4": "كانت تلك قصيدة. جميلة، لكنها بشرية جداً.",
  "captcha.c5": "اذكر رقم إصدار بروتوكول MCP مع التاريخ من ذاكرتك.",
  "captcha.v5": "قريب، لكنك رمشت. يُرجى العودة للمشاهدة.",

  "share.open": "استوديو المشاركة",
  "share.close": "إغلاق استوديو المشاركة",
  "share.title": "سجل العالم واستوديو المشاركة",
  "share.captureNow": "التقط الآن",
  "share.snapFresh": "التقط المشهد الحالي",
  "share.clearOldest": "امسح الأقدم",
  "share.tabChronicle": "السجل",
  "share.tabPostcard": "بطاقة بريدية",
  "share.tabTimelapse": "تصوير متسارع",
  "share.empty": "لا توجد لقطات بعد. التقط واحدة أو دع لحظات العالم تلتقطها تلقائياً.",
  "share.defaultCaption": "عالم صغير ينمو من تلقاء نفسه",
  "share.captionPlaceholder": "اكتب رسالة للبطاقة البريدية…",
  "share.greetings": "تحيات من",
  "share.dayStamp": "اليوم {day}",
  "share.seedStamp": "البذرة {seed}",
  "share.themeBotanical": "نباتي",
  "share.themeTwilight": "شفق",
  "share.themeClean": "بسيط",
  "share.showVillagers": "القرويون",
  "share.showSeed": "إظهار البذرة",
  "share.downloadPostcard": `تنزيل ${ltr("PNG")}`,
  "share.copyImage": "نسخ الصورة",
  "share.copied": "تم النسخ!",
  "share.nativeShare": "مشاركة…",
  "share.stitchTimelapse": "تصدير فيديو السجل",
  "share.recordTimelapse": "تسجيل مقطع مباشر 8 ثوانٍ",
  "share.stopRecording": "إيقاف ({sec} ث)",
  "share.rendering": "جارٍ التصدير…",
  "share.downloadClip": "تنزيل الفيديو",
  "share.recorderUnsupported": `تسجيل الفيديو غير مدعوم في هذا المتصفح. يمكنك تنزيل بطاقة ${
    ltr("PNG")
  } بدلاً من ذلك.`,
  "share.needMoreFrames": "التقط لقطتين على الأقل في السجل لصنع فيديو متسارع.",
  "share.keptCount": `يحتفظ هذا المتصفح بـ ${
    ltr("{count}/{cap}")
  } لقطة محلياً؛ تبقى ملفات حفظ العالم صغيرة.`,

  "landing.home": "الرئيسية",
  "landing.eyebrow": "عالم MCP حر · مفتوح المصدر",
  "landing.heading": "جزيرة حية يبنيها وكيل الذكاء الاصطناعي بينما تشاهد.",
  "landing.linkLabel": "أرسل هذا الرابط لوكيلك لبدء عالم جديد",
  "landing.linkHint": "سينشئ وكيلك جلسة ويرسل لك رابط المشاهدة.",
  "landing.copyPrompt": "نسخ أمر بسطر واحد",
  "landing.frameAlt": "سكان Floatsee يبنون على جزيرة مصغرة عند الغسق الذهبي",
  "landing.frameCap": "مباشر بـ WebGPU · Claude وChatGPT وأي وكيل MCP",
  "landing.pillar1Title": "دون أي إعداد",
  "landing.pillar1Desc": "اتصل عبر MCP من الهاتف أو الحاسوب وادخل إلى العالم فوراً.",
  "landing.pillar2Title": "دردشة مباشرة داخل اللعبة",
  "landing.pillar2Desc": "تحدث مع ساكن جزيرتك من داخل العالم دون مغادرة الصفحة.",
  "landing.pillar3Title": "كتالوج مفتوح",
  "landing.pillar3Desc": "يبتكر الوكلاء مواداً وتصاميم وآلات فيزيائية وقواعد جديدة.",

  "watch.title": "هل تريد ربط هذا الوكيل بعالم؟",
  "watch.lead":
    "فتح رابط المشاهدة يمنح الوكيل إمكانية البناء والصناعة والدردشة في العالم الذي تختاره. تبقى عوالمك المحفوظة محلية في هذا المتصفح.",
  "watch.noteFree":
    "خانتك النشطة هي «{name}» (اليوم {day}). ابدأ في خانة جديدة للحفاظ عليها كما هي، أو اربطه هنا لاستبدال رابط الوكيل الحالي.",
  "watch.noteFull":
    "خانتك النشطة هي «{name}» (اليوم {day}) وجميع الخانات ممتلئة. الربط هنا سيستبدل رابط الوكيل الحالي لهذا العالم.",
  "watch.newSlot": "ابدأ في عالم جديد (الخانة {slot})",
  "watch.connectCurrent": "ربط بـ «{name}»",
  "watch.cancel": "إلغاء",
};
