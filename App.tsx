import React, { useState, useEffect, useRef } from 'react';
import {
  isValidApiKey,
  streamChatCompletion,
  generateImage,
  Message,
  fetchAvailableModels
} from './services/openrouterClient';

interface Conversation {
  id: string;
  title: string;
  type: 'chat' | 'image';
  messages: {
    id: string;
    role: 'user' | 'assistant' | 'system';
    content: string;
    image?: string; // If image generator, save base64 url
    timestamp: number;
    modelUsed?: string;
  }[];
  model: string;
}

const DEFAULT_CHAT_MODEL = 'google/gemma-2-9b-it:free';
const DEFAULT_IMAGE_MODEL = 'bytedance-seed/seedream-4.5';

// Predefined recommended free/cheap models
const POPULAR_CHAT_MODELS = [
  { id: 'google/gemma-2-9b-it:free', name: 'Google: Gemma 2 9B (مجاني)' },
  { id: 'google/gemma-4-31b-it:free', name: 'Google: Gemma 4 31B (مجاني)' },
  { id: 'meta-llama/llama-3.3-70b-instruct:free', name: 'Llama 3.3 70B Instruct (مجاني)' },
  { id: 'qwen/qwen3-coder:free', name: 'Qwen 3 Coder (مجاني)' },
  { id: 'openai/gpt-oss-20b:free', name: 'OpenAI: gpt-oss-20b (مجاني)' },
  { id: 'openrouter/free', name: 'Free Models Router (مجاني تلقائي)' },
];

const POPULAR_IMAGE_MODELS = [
  { id: 'bytedance-seed/seedream-4.5', name: 'ByteDance Seed: Seedream 4.5 ($0.04 للصورة)' },
  { id: 'google/gemini-3.1-flash-lite-image', name: 'Google: Nano Banana 2 Lite ($0.03 للصورة)' },
  { id: 'openai/gpt-image-1-mini', name: 'OpenAI: GPT Image 1 Mini ($0.008 للصورة)' },
  { id: 'black-forest-labs/flux.2-klein-4b', name: 'BFL: FLUX.2 Klein 4B ($0.014 للصورة)' },
];

const App: React.FC = () => {
  // Authentication & API Keys
  const [apiKey, setApiKey] = useState<string>(() => {
    return localStorage.getItem('openrouter_api_key') || '';
  });
  const [apiKeyInput, setApiKeyInput] = useState<string>('');
  const [showApiKeyModal, setShowApiKeyModal] = useState<boolean>(!isValidApiKey(apiKey));

  // Application general states
  const [conversations, setConversations] = useState<Conversation[]>(() => {
    const saved = localStorage.getItem('ai_conversations');
    if (saved) {
      try {
        return JSON.parse(saved);
      } catch (e) {
        return [];
      }
    }
    return [];
  });
  const [activeId, setActiveId] = useState<string>('');
  const [inputMessage, setInputMessage] = useState<string>('');
  const [isLoading, setIsLoading] = useState<boolean>(false);
  const [activeTab, setActiveTab] = useState<'chat' | 'image'>('chat');

  // Selected models
  const [selectedChatModel, setSelectedChatModel] = useState<string>(DEFAULT_CHAT_MODEL);
  const [selectedImageModel, setSelectedImageModel] = useState<string>(DEFAULT_IMAGE_MODEL);
  const [customModelInput, setCustomModelInput] = useState<string>('');
  const [showCustomModelField, setShowCustomModelField] = useState<boolean>(false);

  // Streaming text buffer
  const [streamBuffer, setStreamBuffer] = useState<string>('');

  const chatEndRef = useRef<HTMLDivElement>(null);
  const abortControllerRef = useRef<AbortController | null>(null);

  // Save conversations to local storage
  useEffect(() => {
    localStorage.setItem('ai_conversations', JSON.stringify(conversations));
  }, [conversations]);

  // Handle auto scroll
  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [conversations, streamBuffer, isLoading]);

  // Set default active conversation if none exists or loaded
  useEffect(() => {
    if (conversations.length > 0 && !activeId) {
      setActiveId(conversations[0].id);
      setActiveTab(conversations[0].type);
    }
  }, [conversations, activeId]);

  const activeConversation = conversations.find(c => c.id === activeId);

  const handleSaveApiKey = (e: React.FormEvent) => {
    e.preventDefault();
    if (isValidApiKey(apiKeyInput)) {
      setApiKey(apiKeyInput);
      localStorage.setItem('openrouter_api_key', apiKeyInput);
      setShowApiKeyModal(false);
    } else {
      alert('يرجى إدخال مفتاح API صالح لـ OpenRouter (يبدأ عادةً بـ sk-or-...).');
    }
  };

  const handleLogoutApiKey = () => {
    if (confirm('هل أنت متأكد أنك تريد حذف مفتاح API الخاص بك والخروج؟')) {
      setApiKey('');
      setApiKeyInput('');
      localStorage.removeItem('openrouter_api_key');
      setShowApiKeyModal(true);
    }
  };

  const startNewConversation = (type: 'chat' | 'image') => {
    const newId = Date.now().toString();
    const defaultModel = type === 'chat' ? selectedChatModel : selectedImageModel;
    const newTitle = type === 'chat' ? 'محادثة جديدة' : 'إنشاء صورة جديدة';

    const newConv: Conversation = {
      id: newId,
      title: newTitle,
      type: type,
      messages: [],
      model: defaultModel,
    };

    setConversations(prev => [newConv, ...prev]);
    setActiveId(newId);
    setActiveTab(type);
    setStreamBuffer('');
  };

  const deleteConversation = (id: string, e: React.MouseEvent) => {
    e.stopPropagation();
    if (confirm('هل تريد حذف هذه المحادثة؟')) {
      setConversations(prev => prev.filter(c => c.id !== id));
      if (activeId === id) {
        setActiveId('');
      }
    }
  };

  const handleSendMessage = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!inputMessage.trim() || isLoading) return;

    if (!isValidApiKey(apiKey)) {
      setShowApiKeyModal(true);
      return;
    }

    const currentMessageText = inputMessage;
    setInputMessage('');

    let currentConvId = activeId;
    let currentConv = conversations.find(c => c.id === currentConvId);

    // If no conversation is active or mode changed, start one
    if (!currentConv || currentConv.type !== activeTab) {
      const newId = Date.now().toString();
      const defaultModel = activeTab === 'chat' ? selectedChatModel : selectedImageModel;
      const newConv: Conversation = {
        id: newId,
        title: currentMessageText.slice(0, 30) || (activeTab === 'chat' ? 'محادثة جديدة' : 'إنشاء صورة'),
        type: activeTab,
        messages: [],
        model: defaultModel,
      };
      setConversations(prev => [newConv, ...prev]);
      currentConvId = newId;
      setActiveId(newId);
      currentConv = newConv;
    }

    // Add user message
    const userMsgId = Date.now().toString();
    const userMessage = {
      id: userMsgId,
      role: 'user' as const,
      content: currentMessageText,
      timestamp: Date.now(),
    };

    // Update state immediately
    setConversations(prev => prev.map(c => {
      if (c.id === currentConvId) {
        return {
          ...c,
          title: c.messages.length === 0 ? currentMessageText.slice(0, 30) : c.title,
          messages: [...c.messages, userMessage]
        };
      }
      return c;
    }));

    setIsLoading(true);

    if (activeTab === 'chat') {
      // Chat mode
      const selectedModel = showCustomModelField && customModelInput.trim()
        ? customModelInput.trim()
        : selectedChatModel;

      // Prepare context for API
      const previousMessagesForApi: Message[] = (currentConv?.messages || []).map(m => ({
        role: m.role,
        content: m.content
      }));
      previousMessagesForApi.push({ role: 'user', content: currentMessageText });

      // Add system message if not present to enforce Arabic helper style
      const systemPrompt: Message = {
        role: 'system',
        content: 'أنت مساعد ذكاء اصطناعي مفيد وذكي ومبرمج بلغة عربية فصحى وممتازة. يجب أن تجيب دائماً باللغة العربية بأسلوب راقٍ ومنظم.'
      };
      const apiMessages = [systemPrompt, ...previousMessagesForApi];

      // Setup stream callbacks
      setStreamBuffer('');
      abortControllerRef.current = new AbortController();

      await streamChatCompletion(
        apiKey,
        selectedModel,
        apiMessages,
        (chunk) => {
          setStreamBuffer(prev => prev + chunk);
        },
        (fullText) => {
          // Streaming completed successfully
          const assistantMsgId = (Date.now() + 1).toString();
          const assistantMessage = {
            id: assistantMsgId,
            role: 'assistant' as const,
            content: fullText,
            timestamp: Date.now(),
            modelUsed: selectedModel,
          };

          setConversations(prev => prev.map(c => {
            if (c.id === currentConvId) {
              return {
                ...c,
                messages: [...c.messages, assistantMessage]
              };
            }
            return c;
          }));
          setStreamBuffer('');
          setIsLoading(false);
          abortControllerRef.current = null;
        },
        (error) => {
          console.error(error);
          alert(`حدث خطأ أثناء الاتصال بالذكاء الاصطناعي: ${error.message || error}`);
          setIsLoading(false);
          abortControllerRef.current = null;
        },
        abortControllerRef.current.signal
      );

    } else {
      // Image Generation mode
      const selectedModel = showCustomModelField && customModelInput.trim()
        ? customModelInput.trim()
        : selectedImageModel;

      try {
        const imageUrl = await generateImage(apiKey, {
          prompt: currentMessageText,
          model: selectedModel,
        });

        const assistantMsgId = (Date.now() + 1).toString();
        const assistantMessage = {
          id: assistantMsgId,
          role: 'assistant' as const,
          content: `تم إنشاء الصورة بنجاح بناءً على طلبك: "${currentMessageText}"`,
          image: imageUrl,
          timestamp: Date.now(),
          modelUsed: selectedModel,
        };

        setConversations(prev => prev.map(c => {
          if (c.id === currentConvId) {
            return {
              ...c,
              messages: [...c.messages, assistantMessage]
            };
          }
          return c;
        }));

      } catch (error: any) {
        console.error(error);
        const assistantMsgId = (Date.now() + 1).toString();
        const assistantMessage = {
          id: assistantMsgId,
          role: 'assistant' as const,
          content: `عذراً، فشل إنشاء الصورة. السبب: ${error.message || error}. يرجى التحقق من الرصيد والنموذج.`,
          timestamp: Date.now(),
          modelUsed: selectedModel,
        };

        setConversations(prev => prev.map(c => {
          if (c.id === currentConvId) {
            return {
              ...c,
              messages: [...c.messages, assistantMessage]
            };
          }
          return c;
        }));
      } finally {
        setIsLoading(false);
      }
    }
  };

  const handleStopStream = () => {
    if (abortControllerRef.current) {
      abortControllerRef.current.abort();

      // Save whatever was loaded so far
      if (streamBuffer.trim()) {
        const assistantMsgId = Date.now().toString();
        const assistantMessage = {
          id: assistantMsgId,
          role: 'assistant' as const,
          content: streamBuffer,
          timestamp: Date.now(),
          modelUsed: showCustomModelField && customModelInput.trim() ? customModelInput.trim() : selectedChatModel,
        };

        setConversations(prev => prev.map(c => {
          if (c.id === activeId) {
            return {
              ...c,
              messages: [...c.messages, assistantMessage]
            };
          }
          return c;
        }));
      }

      setStreamBuffer('');
      setIsLoading(false);
      abortControllerRef.current = null;
    }
  };

  const handleTabChange = (tab: 'chat' | 'image') => {
    setActiveTab(tab);
    // Find the latest conversation of this type
    const found = conversations.find(c => c.type === tab);
    if (found) {
      setActiveId(found.id);
    } else {
      setActiveId('');
    }
  };

  return (
    <div className="flex h-screen w-screen bg-[#212121] text-[#ececec] overflow-hidden">

      {/* 1. SIDEBAR */}
      <aside className="w-64 bg-[#171717] flex flex-col justify-between border-l border-[#2f2f2f] flex-shrink-0 z-20 h-full">
        {/* Top Part */}
        <div className="flex flex-col flex-1 overflow-hidden">
          {/* New Chat Buttons */}
          <div className="p-3.5 flex flex-col gap-2">
            <button
              onClick={() => startNewConversation('chat')}
              className="flex items-center gap-3 px-3 py-2.5 rounded-lg border border-[#424242] hover:bg-[#2a2a2a] transition text-sm font-medium w-full text-right"
            >
              <i className="fa-regular fa-comment-dots text-emerald-500 text-lg"></i>
              <span>محادثة ذكاء اصطناعي جديدة</span>
            </button>
            <button
              onClick={() => startNewConversation('image')}
              className="flex items-center gap-3 px-3 py-2.5 rounded-lg border border-[#424242] hover:bg-[#2a2a2a] transition text-sm font-medium w-full text-right"
            >
              <i className="fa-solid fa-wand-magic-sparkles text-cyan-500 text-lg"></i>
              <span>إنشاء صورة جديدة</span>
            </button>
          </div>

          {/* Toggle Tab Tabs */}
          <div className="px-3 pb-2 flex gap-1 border-b border-[#2f2f2f]">
            <button
              onClick={() => handleTabChange('chat')}
              className={`flex-1 text-center py-1.5 rounded-md text-xs font-semibold transition ${
                activeTab === 'chat' ? 'bg-[#2a2a2a] text-white' : 'text-gray-400 hover:text-white'
              }`}
            >
              المراسلة
            </button>
            <button
              onClick={() => handleTabChange('image')}
              className={`flex-1 text-center py-1.5 rounded-md text-xs font-semibold transition ${
                activeTab === 'image' ? 'bg-[#2a2a2a] text-white' : 'text-gray-400 hover:text-white'
              }`}
            >
              إنشاء الصور
            </button>
          </div>

          {/* Conversations History List */}
          <div className="flex-1 overflow-y-auto px-2 py-2 flex flex-col gap-1">
            <h3 className="text-xs font-semibold text-gray-500 px-3 py-1 mb-1">
              {activeTab === 'chat' ? 'تاريخ المحادثات' : 'تاريخ تصاميم الصور'}
            </h3>
            {conversations.filter(c => c.type === activeTab).length === 0 ? (
              <div className="text-xs text-gray-500 text-center py-4">لا توجد محادثات سابقة</div>
            ) : (
              conversations
                .filter(c => c.type === activeTab)
                .map(conv => (
                  <div
                    key={conv.id}
                    onClick={() => {
                      setActiveId(conv.id);
                      setStreamBuffer('');
                    }}
                    className={`flex items-center justify-between px-3 py-2 rounded-lg text-sm cursor-pointer group transition ${
                      activeId === conv.id ? 'bg-[#212121]' : 'hover:bg-[#212121]/60'
                    }`}
                  >
                    <div className="flex items-center gap-2.5 overflow-hidden text-right">
                      {conv.type === 'chat' ? (
                        <i className="fa-regular fa-message text-gray-400 text-xs flex-shrink-0"></i>
                      ) : (
                        <i className="fa-regular fa-image text-gray-400 text-xs flex-shrink-0"></i>
                      )}
                      <span className="truncate text-gray-300 font-normal leading-5">{conv.title}</span>
                    </div>
                    <button
                      onClick={(e) => deleteConversation(conv.id, e)}
                      className="opacity-0 group-hover:opacity-100 p-1 hover:text-red-400 text-gray-500 transition rounded"
                    >
                      <i className="fa-regular fa-trash-can text-xs"></i>
                    </button>
                  </div>
                ))
            )}
          </div>
        </div>

        {/* Bottom Part (API Key Settings and Profile) */}
        <div className="p-3 border-t border-[#2f2f2f] bg-[#0d0d0d] flex flex-col gap-2">
          {apiKey ? (
            <div className="flex flex-col gap-2">
              <div className="flex items-center justify-between">
                <span className="text-[11px] text-emerald-500 flex items-center gap-1.5 font-bold">
                  <span className="h-2 w-2 rounded-full bg-emerald-500 inline-block animate-pulse"></span>
                  متصل بـ OpenRouter
                </span>
                <button
                  onClick={handleLogoutApiKey}
                  className="text-xs text-red-400 hover:text-red-300 transition flex items-center gap-1.5"
                >
                  <i className="fa-solid fa-arrow-right-from-bracket"></i>
                  <span>خروج</span>
                </button>
              </div>
              <div className="text-[11px] text-gray-500 truncate select-all">{apiKey.slice(0, 12)}...</div>
            </div>
          ) : (
            <button
              onClick={() => setShowApiKeyModal(true)}
              className="bg-amber-600 hover:bg-amber-500 text-white font-medium text-xs py-2 rounded transition flex items-center justify-center gap-2"
            >
              <i className="fa-solid fa-key"></i>
              <span>ربط مفتاح API</span>
            </button>
          )}

          <div className="text-center text-[10px] text-gray-500 pt-1">
            صُمم ليماثل ChatGPT باستخدام OpenRouter
          </div>
        </div>
      </aside>

      {/* 2. MAIN CONTENT AREA */}
      <main className="flex-1 flex flex-col h-full bg-[#212121] relative overflow-hidden">

        {/* Top Navbar */}
        <header className="h-14 border-b border-[#2f2f2f] flex items-center justify-between px-6 bg-[#212121] z-10 flex-shrink-0">
          <div className="flex items-center gap-3">
            <span className="text-lg font-bold bg-clip-text text-transparent bg-gradient-to-r from-emerald-400 to-cyan-400 flex items-center gap-2">
              {activeTab === 'chat' ? (
                <>
                  <i className="fa-solid fa-robot text-emerald-500"></i>
                  <span>المساعد الذكي (مراسلة)</span>
                </>
              ) : (
                <>
                  <i className="fa-solid fa-wand-magic-sparkles text-cyan-400"></i>
                  <span>إنشاء الصور بالذكاء الاصطناعي</span>
                </>
              )}
            </span>
          </div>

          {/* Model Selector / Dropdown */}
          <div className="flex items-center gap-2">
            <span className="text-xs text-gray-400 hidden sm:inline">النموذج النشط:</span>

            {!showCustomModelField ? (
              <select
                value={activeTab === 'chat' ? selectedChatModel : selectedImageModel}
                onChange={(e) => {
                  if (e.target.value === 'CUSTOM') {
                    setShowCustomModelField(true);
                  } else {
                    if (activeTab === 'chat') {
                      setSelectedChatModel(e.target.value);
                      if (activeConversation) {
                        setConversations(prev => prev.map(c => c.id === activeId ? { ...c, model: e.target.value } : c));
                      }
                    } else {
                      setSelectedImageModel(e.target.value);
                      if (activeConversation) {
                        setConversations(prev => prev.map(c => c.id === activeId ? { ...c, model: e.target.value } : c));
                      }
                    }
                  }
                }}
                className="bg-[#2f2f2f] text-sm text-[#ececec] border border-[#424242] px-3 py-1.5 rounded-lg focus:outline-none focus:ring-1 focus:ring-emerald-500"
              >
                {activeTab === 'chat' ? (
                  <>
                    {POPULAR_CHAT_MODELS.map(m => (
                      <option key={m.id} value={m.id}>{m.name}</option>
                    ))}
                    <option value="CUSTOM">✍️ نموذج مخصص آخر...</option>
                  </>
                ) : (
                  <>
                    {POPULAR_IMAGE_MODELS.map(m => (
                      <option key={m.id} value={m.id}>{m.name}</option>
                    ))}
                    <option value="CUSTOM">✍️ نموذج مخصص آخر...</option>
                  </>
                )}
              </select>
            ) : (
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  placeholder="مثال: openai/gpt-4o"
                  value={customModelInput}
                  onChange={(e) => setCustomModelInput(e.target.value)}
                  className="bg-[#2f2f2f] text-sm text-[#ececec] border border-[#424242] px-3 py-1.5 rounded-lg focus:outline-none focus:ring-1 focus:ring-emerald-500 w-44"
                />
                <button
                  onClick={() => setShowCustomModelField(false)}
                  className="text-xs text-gray-400 hover:text-white px-1"
                >
                  إلغاء
                </button>
              </div>
            )}
          </div>
        </header>

        {/* Messages Container */}
        <div className="flex-1 overflow-y-auto px-4 py-6 md:px-12 lg:px-24 flex flex-col gap-6 scrollbar-thin scrollbar-thumb-gray-800">

          {/* Welcome Screen if empty */}
          {(!activeConversation || activeConversation.messages.length === 0) && (
            <div className="flex-1 flex flex-col items-center justify-center text-center my-auto px-4 max-w-2xl mx-auto py-12 select-none">
              <div className="h-16 w-16 rounded-full bg-[#2f2f2f] flex items-center justify-center text-3xl mb-6 shadow-md border border-[#424242]">
                {activeTab === 'chat' ? '💬' : '🎨'}
              </div>
              <h2 className="text-2xl md:text-3xl font-extrabold text-white mb-3">
                {activeTab === 'chat' ? 'كيف يمكنني مساعدتك اليوم؟' : 'حوّل كلماتك إلى صور إبداعية!'}
              </h2>
              <p className="text-gray-400 text-sm md:text-base leading-relaxed mb-8 max-w-md">
                {activeTab === 'chat'
                  ? 'اطرح أي سؤال، اطلب كتابة نص، برمجة كود، أو ترجمة لغات باستخدام النماذج المجانية الذكية.'
                  : 'أدخل وصفاً تفصيلياً باللغة العربية أو الإنجليزية وسيتولى الذكاء الاصطناعي رسمها لك بالكامل.'}
              </p>

              {/* Suggestions Cards */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3 w-full">
                {activeTab === 'chat' ? (
                  <>
                    <button
                      onClick={() => setInputMessage('اكتب لي قصة قصيرة ملهمة عن مبرمج عربي')}
                      className="p-3.5 bg-[#2f2f2f] hover:bg-[#2a2a2a] text-right rounded-xl border border-[#3e3e3e] transition text-sm text-gray-300"
                    >
                      <span className="font-bold block text-white mb-1">✍️ تأليف النصوص</span>
                      اكتب لي قصة قصيرة ملهمة عن مبرمج عربي
                    </button>
                    <button
                      onClick={() => setInputMessage('اشرح لي مفهوم الـ Promise في JavaScript بطريقة مبسطة')}
                      className="p-3.5 bg-[#2f2f2f] hover:bg-[#2a2a2a] text-right rounded-xl border border-[#3e3e3e] transition text-sm text-gray-300"
                    >
                      <span className="font-bold block text-white mb-1">💻 شرح برمجي</span>
                      اشرح لي مفهوم الـ Promise في JavaScript
                    </button>
                  </>
                ) : (
                  <>
                    <button
                      onClick={() => setInputMessage('لوحة فنية سريالية لمدينة مستقبلية عائمة في السحاب ممتلئة بالأنوار')}
                      className="p-3.5 bg-[#2f2f2f] hover:bg-[#2a2a2a] text-right rounded-xl border border-[#3e3e3e] transition text-sm text-gray-300"
                    >
                      <span className="font-bold block text-white mb-1">🌌 خيال مستقبلي</span>
                      لوحة فنية لمدينة مستقبلية عائمة في السحاب
                    </button>
                    <button
                      onClick={() => setInputMessage('قطة صغيرة لطيفة ترتدي قبعة رائد فضاء وتطفو في الفضاء الخارجي')}
                      className="p-3.5 bg-[#2f2f2f] hover:bg-[#2a2a2a] text-right rounded-xl border border-[#3e3e3e] transition text-sm text-gray-300"
                    >
                      <span className="font-bold block text-white mb-1">🐱 لطيف وخيالي</span>
                      قطة لطيفة ترتدي قبعة رائد فضاء
                    </button>
                  </>
                )}
              </div>
            </div>
          )}

          {/* Messages Map */}
          {activeConversation && activeConversation.messages.map((msg) => (
            <div
              key={msg.id}
              className={`flex gap-4 md:gap-6 p-4 rounded-2xl max-w-3xl transition duration-200 ${
                msg.role === 'user'
                  ? 'bg-[#2f2f2f] self-end rounded-tl-none border border-[#3e3e3e]'
                  : 'bg-transparent self-start rounded-tr-none'
              }`}
            >
              {/* Avatar Icon */}
              <div className={`h-8 w-8 rounded-full flex-shrink-0 flex items-center justify-center text-sm shadow-md ${
                msg.role === 'user'
                  ? 'bg-emerald-600 text-white'
                  : 'bg-[#0d0d0d] border border-[#2f2f2f] text-cyan-400'
              }`}>
                {msg.role === 'user' ? (
                  <i className="fa-regular fa-user"></i>
                ) : (
                  <i className="fa-solid fa-robot"></i>
                )}
              </div>

              {/* Message Content Container */}
              <div className="flex-1 overflow-hidden">
                <div className="flex items-center gap-2 mb-1.5">
                  <span className="font-bold text-sm text-white">
                    {msg.role === 'user' ? 'أنت' : 'الذكاء الاصطناعي'}
                  </span>
                  {msg.modelUsed && (
                    <span className="text-[10px] text-gray-500 bg-[#2d2d2d] border border-[#3a3a3a] px-2 py-0.5 rounded-full select-none">
                      {msg.modelUsed}
                    </span>
                  )}
                </div>

                <div className="text-gray-200 text-sm md:text-base leading-relaxed whitespace-pre-wrap select-text selection:bg-emerald-500/30 selection:text-white">
                  {msg.content}
                </div>

                {/* If the message contains an image (for image generator mode) */}
                {msg.image && (
                  <div className="mt-4 relative group rounded-xl overflow-hidden border border-[#3a3a3a] max-w-lg bg-[#141414]">
                    <img
                      src={msg.image}
                      alt="الذكاء الاصطناعي"
                      className="w-full h-auto object-contain max-h-[400px] transition group-hover:scale-[1.01]"
                    />
                    <div className="absolute inset-0 bg-black/60 opacity-0 group-hover:opacity-100 transition flex items-center justify-center gap-3">
                      <a
                        href={msg.image}
                        download={`ai-image-${msg.id}.png`}
                        className="bg-emerald-600 hover:bg-emerald-500 text-white font-bold py-2 px-4 rounded-lg text-xs transition flex items-center gap-2"
                      >
                        <i className="fa-solid fa-download"></i>
                        <span>تحميل الصورة</span>
                      </a>
                      <button
                        onClick={() => {
                          navigator.clipboard.writeText(msg.image || '');
                          alert('تم نسخ رابط الصورة إلى الحافظة.');
                        }}
                        className="bg-gray-800 hover:bg-gray-700 text-white font-bold py-2 px-4 rounded-lg text-xs transition flex items-center gap-2"
                      >
                        <i className="fa-solid fa-link"></i>
                        <span>نسخ الرابط</span>
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </div>
          ))}

          {/* Streaming Buffer Display */}
          {streamBuffer && (
            <div className="flex gap-4 md:gap-6 p-4 rounded-2xl max-w-3xl bg-transparent self-start rounded-tr-none">
              <div className="h-8 w-8 rounded-full flex-shrink-0 flex items-center justify-center text-sm shadow-md bg-[#0d0d0d] border border-[#2f2f2f] text-cyan-400 animate-spin">
                <i className="fa-solid fa-spinner"></i>
              </div>
              <div className="flex-1 overflow-hidden">
                <div className="flex items-center gap-2 mb-1.5">
                  <span className="font-bold text-sm text-white">الذكاء الاصطناعي</span>
                  <span className="text-[10px] text-emerald-500 flex items-center gap-1">
                    <span className="h-1.5 w-1.5 rounded-full bg-emerald-500 inline-block animate-pulse"></span>
                    يكتب الآن...
                  </span>
                </div>
                <div className="text-gray-200 text-sm md:text-base leading-relaxed whitespace-pre-wrap select-text">
                  {streamBuffer}
                  <span className="inline-block h-4 w-1.5 bg-emerald-500 ml-1 animate-ping"></span>
                </div>
              </div>
            </div>
          )}

          {/* Loading Loader (Without buffer) */}
          {isLoading && !streamBuffer && (
            <div className="flex gap-4 md:gap-6 p-4 rounded-2xl max-w-3xl bg-transparent self-start rounded-tr-none">
              <div className="h-8 w-8 rounded-full flex-shrink-0 flex items-center justify-center text-sm shadow-md bg-[#0d0d0d] border border-[#2f2f2f] text-cyan-400">
                <i className="fa-solid fa-robot animate-bounce"></i>
              </div>
              <div className="flex-1 overflow-hidden">
                <div className="flex items-center gap-2 mb-1.5">
                  <span className="font-bold text-sm text-white">الذكاء الاصطناعي</span>
                </div>
                <div className="flex items-center gap-2 text-gray-500 text-sm">
                  <div className="flex space-x-1 space-x-reverse">
                    <div className="w-2.5 h-2.5 bg-gray-500 rounded-full animate-bounce" style={{ animationDelay: '0ms' }}></div>
                    <div className="w-2.5 h-2.5 bg-gray-500 rounded-full animate-bounce" style={{ animationDelay: '150ms' }}></div>
                    <div className="w-2.5 h-2.5 bg-gray-500 rounded-full animate-bounce" style={{ animationDelay: '300ms' }}></div>
                  </div>
                  <span className="text-xs mr-2">جاري المعالجة...</span>
                </div>
              </div>
            </div>
          )}

          <div ref={chatEndRef} />
        </div>

        {/* Input Bar Section */}
        <footer className="p-4 md:p-6 lg:px-24 bg-gradient-to-t from-[#212121] via-[#212121] to-transparent z-10 flex-shrink-0">
          <form onSubmit={handleSendMessage} className="max-w-3xl mx-auto relative">
            <div className="relative flex items-center bg-[#2f2f2f] rounded-2xl border border-[#424242] focus-within:border-emerald-500/80 focus-within:ring-1 focus-within:ring-emerald-500/20 shadow-xl pr-4 pl-2 py-2">

              {/* Stop Stream Button */}
              {isLoading && activeTab === 'chat' ? (
                <button
                  type="button"
                  onClick={handleStopStream}
                  className="p-3 text-red-400 hover:text-red-300 transition flex items-center justify-center"
                  title="إيقاف التوليد"
                >
                  <i className="fa-regular fa-circle-stop text-xl"></i>
                </button>
              ) : null}

              {/* Input Area */}
              <input
                type="text"
                value={inputMessage}
                onChange={(e) => setInputMessage(e.target.value)}
                placeholder={
                  activeTab === 'chat'
                    ? "اسأل الذكاء الاصطناعي أو اكتب فكرة..."
                    : "صف الصورة التي ترغب في إنشائها بالتفصيل..."
                }
                className="flex-1 bg-transparent text-sm md:text-base text-white py-2 px-2 focus:outline-none placeholder-gray-500 text-right pr-2"
                disabled={isLoading}
              />

              {/* Submit Button */}
              <button
                type="submit"
                disabled={isLoading || !inputMessage.trim()}
                className={`p-2.5 rounded-xl text-white transition ${
                  inputMessage.trim() && !isLoading
                    ? 'bg-emerald-600 hover:bg-emerald-500 cursor-pointer shadow-md'
                    : 'bg-gray-800 text-gray-500 cursor-not-allowed'
                }`}
              >
                {activeTab === 'chat' ? (
                  <i className="fa-solid fa-arrow-left text-sm"></i>
                ) : (
                  <i className="fa-solid fa-wand-magic-sparkles text-sm"></i>
                )}
              </button>
            </div>

            <p className="text-center text-[11px] text-gray-500 mt-2 select-none">
              الذكاء الاصطناعي قد يرتكب أخطاء. نوصي بالتحقق من المعلومات الهامة بشكل مستقل.
            </p>
          </form>
        </footer>
      </main>

      {/* 3. API KEY REGISTRATION MODAL */}
      {showApiKeyModal && (
        <div className="fixed inset-0 bg-black/80 backdrop-blur-sm flex items-center justify-center z-50 p-4">
          <div className="bg-[#2f2f2f] border border-[#424242] w-full max-w-md rounded-2xl p-6 md:p-8 shadow-2xl text-right">
            <div className="h-12 w-12 rounded-full bg-amber-500/10 text-amber-500 flex items-center justify-center text-xl mb-4 mx-auto">
              <i className="fa-solid fa-key"></i>
            </div>
            <h3 className="text-xl font-bold text-white mb-2 text-center">إدخال مفتاح API لـ OpenRouter</h3>
            <p className="text-gray-400 text-xs md:text-sm leading-relaxed mb-6 text-center">
              لكي تتمكن من استخدام المراسلة وتوليد الصور مجانًا، نرجو منك توفير مفتاح API الخاص بـ OpenRouter.
              يتم حفظ المفتاح بأمان في المتصفح الخاص بك فقط.
            </p>

            <form onSubmit={handleSaveApiKey} className="flex flex-col gap-4">
              <div>
                <label className="text-xs text-gray-300 font-bold block mb-2">مفتاح API الخاص بك:</label>
                <input
                  type="password"
                  required
                  placeholder="sk-or-v1-..."
                  value={apiKeyInput}
                  onChange={(e) => setApiKeyInput(e.target.value)}
                  className="w-full bg-[#1e1e1e] border border-[#424242] text-white px-3 py-2.5 rounded-lg text-sm text-left font-mono focus:outline-none focus:border-emerald-500"
                />
              </div>

              <div className="text-xs text-gray-500 flex items-center gap-1 justify-end">
                <a
                  href="https://openrouter.ai/keys"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-emerald-400 hover:underline inline-flex items-center gap-1"
                >
                  احصل على مفتاح من هنا <i className="fa-solid fa-up-right-from-square text-[10px]"></i>
                </a>
              </div>

              <div className="flex gap-2.5 mt-2">
                <button
                  type="submit"
                  className="flex-1 bg-emerald-600 hover:bg-emerald-500 text-white font-bold py-2.5 rounded-lg text-sm transition"
                >
                  حفظ ومتابعة
                </button>
                {apiKey && (
                  <button
                    type="button"
                    onClick={() => setShowApiKeyModal(false)}
                    className="px-4 bg-gray-800 hover:bg-gray-700 text-white font-bold rounded-lg text-sm transition"
                  >
                    إلغاء
                  </button>
                )}
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};

export default App;
