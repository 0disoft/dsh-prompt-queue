import { currentLanguage } from "./i18n.js";
import { initial } from "./library.js";

export function starterLists(doc = initial()) {
  const pack = examples.get(currentLanguage());
  // Do not replace saved lists or edits, even before the first save.
  if (
    !pack ||
    doc.revision !== "initial" ||
    JSON.stringify(doc) !== JSON.stringify(initial())
  )
    return doc;
  return initial(undefined, pack);
}

export function starterPacks() {
  return [
    initial(),
    ...Array.from(examples.values(), (pack) => initial(undefined, pack)),
  ];
}
const examples = new Map(
  Object.entries({
    en: {
      names: [
        "Park walk invitation",
        "Book club invitation",
        "Polish the wording",
        "Explore alternatives",
        "Park walk with variations",
        "Book club with variations",
      ],
      openers: [
        "Write a three-sentence invitation to a free walk starting at the park entrance on Saturday at 10 am. Reply only in chat.",
        "Write a three-sentence invitation to a free book club at the library on Wednesday at 7 pm. Reply only in chat.",
      ],
      steps: [
        "Make the purpose of the event clear in the first sentence.",
        "List two questions a newcomer might ask.",
        "Answer both questions using only details in the invitation.",
        "Use those answers to make the invitation easier to read.",
        "Show only the final invitation with a title and body.",
      ],
      topics: [
        "Title",
        "Opening",
        "Key details",
        "Plain language",
        "Closing",
        "One-line summary",
      ],
      tasks: [
        "Suggest a short title for the invitation that differs from previous suggestions. If there is no invitation, use a neighborhood picnic.",
        "Write a new opening sentence welcoming first-time visitors.",
        "Present the key details in a different order, using only confirmed facts.",
        "Choose one difficult phrase and rewrite it in a new, simpler sentence.",
        "Write a fresh closing sentence inviting people to join.",
        "Summarize the whole invitation in one sentence using different wording.",
      ],
    },
    "zh-Hans": {
      names: [
        "公园散步邀请",
        "读书会邀请",
        "润色文字",
        "探索不同表达",
        "公园散步邀请与改写",
        "读书会邀请与改写",
      ],
      openers: [
        "请用三句话邀请大家参加周六上午十点从公园入口出发的免费散步活动。仅在对话中回复。",
        "请用三句话邀请大家参加周三晚上七点在图书馆举办的免费读书会。仅在对话中回复。",
      ],
      steps: [
        "修改首句，明确活动目的。",
        "列出初次参加者可能会问的两个问题。",
        "只根据邀请函中的信息回答这两个问题。",
        "根据刚才的回答，让邀请函更易读。",
        "只展示最终邀请函的标题和正文。",
      ],
      topics: ["标题", "开场白", "关键信息", "通俗表达", "结尾", "一句话摘要"],
      tasks: [
        "给邀请函拟一个不同于之前的简短标题。若没有邀请函，请以社区野餐为主题。",
        "写一句新的开场白，欢迎首次参加的人。",
        "只使用确定的事实，换一种顺序整理关键信息。",
        "选一处难懂的表达，换成一句新的大白话。",
        "写一句新的结尾，鼓励大家参加。",
        "换一种说法，用一句话概括邀请函。",
      ],
    },
    es: {
      names: [
        "Invitación a un paseo",
        "Invitación al club de lectura",
        "Pulir el texto",
        "Explorar alternativas",
        "Paseo con variantes",
        "Club de lectura con variantes",
      ],
      openers: [
        "Redacta en tres frases una invitación a un paseo gratuito desde la entrada del parque el sábado a las 10. Responde solo en el chat.",
        "Redacta en tres frases una invitación a un club de lectura gratuito en la biblioteca el miércoles a las 19. Responde solo en el chat.",
      ],
      steps: [
        "Aclara el objetivo del evento en la primera frase.",
        "Plantea dos preguntas de alguien que asiste por primera vez.",
        "Responde solo con datos de la invitación.",
        "Usa las respuestas para facilitar la lectura de la invitación.",
        "Muestra solo el título y el texto final de la invitación.",
      ],
      topics: [
        "Título",
        "Apertura",
        "Datos clave",
        "Lenguaje sencillo",
        "Cierre",
        "Resumen breve",
      ],
      tasks: [
        "Propón un título corto distinto de los anteriores. Si no hay invitación, usa un pícnic vecinal.",
        "Escribe una nueva frase de bienvenida para quienes vienen por primera vez.",
        "Ordena los datos clave de otra forma, sin añadir información.",
        "Reescribe una expresión difícil en una frase nueva y sencilla.",
        "Escribe una nueva frase final que anime a participar.",
        "Resume la invitación en una frase con palabras distintas.",
      ],
    },
    fr: {
      names: [
        "Invitation à une balade",
        "Invitation au club de lecture",
        "Améliorer le texte",
        "Explorer des variantes",
        "Balade et variantes",
        "Club de lecture et variantes",
      ],
      openers: [
        "Rédige en trois phrases une invitation à une balade gratuite au départ de l’entrée du parc samedi à 10 h. Réponds uniquement dans le chat.",
        "Rédige en trois phrases une invitation à un club de lecture gratuit à la bibliothèque mercredi à 19 h. Réponds uniquement dans le chat.",
      ],
      steps: [
        "Précise le but de la rencontre dès la première phrase.",
        "Propose deux questions que pourrait poser une personne qui vient pour la première fois.",
        "Réponds aux deux questions avec les seules informations de l’invitation.",
        "Utilise ces réponses pour rendre l’invitation plus lisible.",
        "Affiche uniquement le titre et le texte final de l’invitation.",
      ],
      topics: [
        "Titre",
        "Introduction",
        "Informations clés",
        "Langage simple",
        "Conclusion",
        "Résumé en une phrase",
      ],
      tasks: [
        "Propose un titre court différent des précédents. Sans invitation, prends un pique-nique de quartier comme thème.",
        "Écris une nouvelle phrase de bienvenue pour les nouveaux venus.",
        "Présente les informations clés dans un autre ordre sans rien inventer.",
        "Reformule une expression difficile dans une nouvelle phrase simple.",
        "Propose une nouvelle phrase finale qui invite à participer.",
        "Résume l’invitation en une phrase avec une formulation différente.",
      ],
    },
    hi: {
      names: [
        "पार्क में सैर का निमंत्रण",
        "पुस्तक क्लब का निमंत्रण",
        "भाषा सुधारें",
        "विकल्प खोजें",
        "सैर और उसके विकल्प",
        "पुस्तक क्लब और उसके विकल्प",
      ],
      openers: [
        "शनिवार सुबह 10 बजे पार्क के प्रवेश द्वार से शुरू होने वाली मुफ़्त सैर के लिए तीन वाक्यों का निमंत्रण लिखें। केवल चैट में जवाब दें।",
        "बुधवार शाम 7 बजे पुस्तकालय में होने वाली मुफ़्त पुस्तक क्लब बैठक का निमंत्रण तीन वाक्यों में लिखें। केवल चैट में जवाब दें।",
      ],
      steps: [
        "पहले वाक्य में बैठक का उद्देश्य स्पष्ट करें।",
        "पहली बार आने वाले व्यक्ति के दो संभावित सवाल लिखें।",
        "केवल निमंत्रण की जानकारी से दोनों सवालों के जवाब दें।",
        "इन जवाबों से निमंत्रण को और आसान बनाएँ।",
        "सिर्फ़ अंतिम निमंत्रण का शीर्षक और पाठ दिखाएँ।",
      ],
      topics: [
        "शीर्षक",
        "पहला वाक्य",
        "मुख्य जानकारी",
        "सरल भाषा",
        "समापन",
        "एक पंक्ति का सार",
      ],
      tasks: [
        "निमंत्रण का एक छोटा शीर्षक सुझाएँ जो पहले दिए शीर्षकों से अलग हो। निमंत्रण न हो तो मोहल्ले की पिकनिक को विषय बनाएँ।",
        "पहली बार आने वालों के स्वागत में एक नया शुरुआती वाक्य लिखें।",
        "केवल पक्के तथ्यों से मुख्य जानकारी को नए क्रम में रखें।",
        "एक कठिन अभिव्यक्ति को नए सरल वाक्य में बदलें।",
        "लोगों को भाग लेने के लिए आमंत्रित करने वाला नया अंतिम वाक्य लिखें।",
        "अलग शब्दों में एक वाक्य में निमंत्रण का सार लिखें।",
      ],
    },
  }),
);
