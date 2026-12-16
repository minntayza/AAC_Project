import React, { useState, useEffect, useRef } from 'react';
import {
  LayoutDashboard,
  PlusCircle,
  Mic,
  Settings,
  LogOut,
  Menu,
  X,
  Check,
  Upload,
  Square,
  User,
  KeyRound,
  Sparkles,
  BookOpen,
  Image as ImageIcon,
  Smile,
  Volume2,
  ShieldCheck,
  Trash2,
  Edit3,
  BarChart3,
  Play
} from 'lucide-react';
import { changePassword, saveCustomCard, getCustomCards, deleteCustomCard, updateCustomCard, getIcons, type CustomCardData, type IconData } from '../api';
import { playTTS, stopTTS } from '../ttsCache';
import { AnalyticsBoard } from './AnalyticsBoard';

interface ParentPortalProps {
  user: { id: string; username: string; role: string; child_nickname?: string; child_gender?: string; child_birth_year?: string };
  onExit: () => void;
  onLogout: () => void;
}

export const ParentPortal: React.FC<ParentPortalProps> = ({ user, onExit, onLogout }) => {
  const [activeTab, setActiveTab] = useState<'library' | 'add_card' | 'story_studio' | 'analytics' | 'settings'>('library');
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [customCards, setCustomCards] = useState<CustomCardData[]>([]);
  const [apiIcons, setApiIcons] = useState<IconData[]>([]);

  // Editing Card State
  const [editingCard, setEditingCard] = useState<CustomCardData | null>(null);

  // Settings: Change Password
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [passwordMsg, setPasswordMsg] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [passwordLoading, setPasswordLoading] = useState(false);

  // Add Card Form State (Option 1 & 2: Emoji or Photo Upload + AI speech or Voice Recorder)
  const [cardCategory, setCardCategory] = useState<string>('object');
  const [cardBurmese, setCardBurmese] = useState('');
  const [cardEnglish, setCardEnglish] = useState('');
  const [cardMediaMode, setCardMediaMode] = useState<'emoji' | 'photo'>('emoji');
  const [cardEmoji, setCardEmoji] = useState('⭐');
  const [cardPhotoUrl, setCardPhotoUrl] = useState('');
  const [cardAudioMode, setCardAudioMode] = useState<'ai_speech' | 'custom_voice'>('ai_speech');
  const [cardAudioUrl, setCardAudioUrl] = useState('');

  // Voice Recording State
  const [isRecording, setIsRecording] = useState(false);
  const [recordedAudioBlob, setRecordedAudioBlob] = useState<Blob | null>(null);
  const [recordedPreviewUrl, setRecordedPreviewUrl] = useState<string>('');
  const [recordingSeconds, setRecordingSeconds] = useState(0);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);

  // Story Studio (Option 3: 1-Minute Story Recording)
  const [storyTitle, setStoryTitle] = useState('');
  const [storyAudioBlob, setStoryAudioBlob] = useState<Blob | null>(null);
  const [storyPreviewUrl, setStoryPreviewUrl] = useState<string>('');
  const [storyRecording, setStoryRecording] = useState(false);
  const [storySeconds, setStorySeconds] = useState(0);
  const [playingStoryId, setPlayingStoryId] = useState<string | null>(null);
  const storyRecorderRef = useRef<MediaRecorder | null>(null);
  const storyChunksRef = useRef<Blob[]>([]);
  const storyTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const [cardSuccessMsg, setCardSuccessMsg] = useState('');

  // Memoize and cleanly revoke Blob object URLs (prevents audio reset on keystroke & memory leaks)
  useEffect(() => {
    if (!recordedAudioBlob) {
      setRecordedPreviewUrl('');
      return;
    }
    const url = URL.createObjectURL(recordedAudioBlob);
    setRecordedPreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [recordedAudioBlob]);

  useEffect(() => {
    if (!storyAudioBlob) {
      setStoryPreviewUrl('');
      return;
    }
    const url = URL.createObjectURL(storyAudioBlob);
    setStoryPreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [storyAudioBlob]);

  // Clean up timers and audio on unmount
  useEffect(() => {
    return () => {
      if (timerRef.current) clearInterval(timerRef.current);
      if (storyTimerRef.current) clearInterval(storyTimerRef.current);
      stopTTS();
    };
  }, []);

  // Fetch custom cards & Admin DB photo icons on mount
  useEffect(() => {
    getCustomCards(user.id).then(cards => setCustomCards(cards)).catch(() => { });
    getIcons().then(icons => setApiIcons(icons)).catch(() => { });
  }, [user.id]);

  // Handle Photo Upload File
  const handlePhotoUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      const reader = new FileReader();
      reader.onload = (event) => {
        setCardPhotoUrl(event.target?.result as string);
      };
      reader.readAsDataURL(file);
    }
  };

  // Voice Recorder Controls (????????)
  const startRecordingVoice = async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const mediaRecorder = new MediaRecorder(stream);
      mediaRecorderRef.current = mediaRecorder;
      audioChunksRef.current = [];

      mediaRecorder.ondataavailable = (event) => {
        if (event.data.size > 0) audioChunksRef.current.push(event.data);
      };

      mediaRecorder.onstop = () => {
        const audioBlob = new Blob(audioChunksRef.current, { type: 'audio/webm' });
        setRecordedAudioBlob(audioBlob);
        const reader = new FileReader();
        reader.onloadend = () => {
          setCardAudioUrl(reader.result as string);
        };
        reader.readAsDataURL(audioBlob);
        stream.getTracks().forEach(track => track.stop());
      };

      mediaRecorder.start();
      setIsRecording(true);
      setRecordingSeconds(0);
      timerRef.current = setInterval(() => {
        setRecordingSeconds(prev => prev + 1);
      }, 1000);
    } catch (err) {
      alert('မိုက်ခရိုဖုန်း အသုံးပြုခွင့် မရရှိပါ (Microphone access denied)');
    }
  };

  const stopRecordingVoice = () => {
    if (mediaRecorderRef.current && mediaRecorderRef.current.state === 'recording') {
      mediaRecorderRef.current.stop();
    }
    setIsRecording(false);
    if (timerRef.current) {
      clearInterval(timerRef.current);
      timerRef.current = null;
    }
  };

  // 1-Minute Story Recorder Controls
  const startStoryRecording = async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const mediaRecorder = new MediaRecorder(stream);
      storyRecorderRef.current = mediaRecorder;
      storyChunksRef.current = [];

      mediaRecorder.ondataavailable = (event) => {
        if (event.data.size > 0) storyChunksRef.current.push(event.data);
      };

      mediaRecorder.onstop = () => {
        const audioBlob = new Blob(storyChunksRef.current, { type: 'audio/webm' });
        setStoryAudioBlob(audioBlob);
        stream.getTracks().forEach(track => track.stop());
      };

      mediaRecorder.start();
      setStoryRecording(true);
      setStorySeconds(0);
      storyTimerRef.current = setInterval(() => {
        setStorySeconds(prev => {
          if (prev >= 59) {
            stopStoryRecording();
            return 60;
          }
          return prev + 1;
        });
      }, 1000);
    } catch {
      alert('မိုက်ခရိုဖုန်း အသုံးပြုခွင့် မရရှိပါ (Microphone access denied)');
    }
  };

  const stopStoryRecording = () => {
    if (storyRecorderRef.current && storyRecorderRef.current.state === 'recording') {
      storyRecorderRef.current.stop();
    }
    setStoryRecording(false);
    if (storyTimerRef.current) {
      clearInterval(storyTimerRef.current);
      storyTimerRef.current = null;
    }
  };

  const nonStoryCustomCards = customCards.filter(c => c.card_type !== 'story_1min');
  const storyCards = customCards.filter(c => c.card_type === 'story_1min');
  const defaultIcons = apiIcons.filter(icon => !icon.id.startsWith('custom_'));

  // Delete Card Handler
  const handleDeleteCard = async (cardId?: string) => {
    if (!cardId) return;
    if (window.confirm('ဤကတ်ကို ဖျက်ရန် သေချာပါသလား (Are you sure you want to delete this card?)')) {
      try {
        await deleteCustomCard(cardId, user.id);
        setCustomCards(prev => prev.filter(c => c.id !== cardId));
        setCardSuccessMsg('ကတ် ပယ်ဖျက်ပြီးပါပြီ (Card deleted successfully)');
        setTimeout(() => setCardSuccessMsg(''), 3000);
      } catch (err) {
        alert('ကတ် ဖျက်ရန် မအောင်မြင်ပါ (Failed to delete card)');
      }
    }
  };

  // Update Card Submit Handler
  const handleUpdateCardSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingCard || !editingCard.id) return;
    try {
      const updated = await updateCustomCard(editingCard.id, editingCard, user.id);
      setCustomCards(prev => prev.map(c => c.id === editingCard.id ? updated : c));
      setEditingCard(null);
      setCardSuccessMsg('ကတ် အချက်အလက် ပြင်ဆင်ပြီးပါပြီ (Card updated successfully)');
      setTimeout(() => setCardSuccessMsg(''), 3000);
    } catch (err) {
      alert('ကတ် ပြင်ဆင်မှု မအောင်မြင်ပါ');
    }
  };

  // Save New Card Handler
  const handleSaveCard = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!cardBurmese) return;

    const newCardData: CustomCardData = {
      user_id: user.id,
      category: cardCategory,
      burmese: cardBurmese,
      englishMeaning: cardEnglish || cardBurmese,
      emoji: cardMediaMode === 'emoji' ? cardEmoji : '📷',
      image_url: cardMediaMode === 'photo' ? cardPhotoUrl : '',
      audio_url: cardAudioMode === 'custom_voice' ? cardAudioUrl : '',
      card_type: cardAudioMode === 'custom_voice' ? 'custom_voice' : 'ai_speech',
    };

    try {
      const saved = await saveCustomCard(newCardData);
      setCustomCards(prev => [...prev, saved]);
      setCardSuccessMsg('ကတ်အသစ် သိမ်းဆည်းပြီးပါပြီ (New card saved successfully!)');
      // Reset form
      setCardBurmese('');
      setCardEnglish('');
      setCardPhotoUrl('');
      setCardAudioUrl('');
      setRecordedAudioBlob(null);
      setTimeout(() => setCardSuccessMsg(''), 3000);
    } catch (err) {
      alert('ကတ် သိမ်းဆည်းမှု မအောင်မြင်ပါ (Failed to save card)');
    }
  };

  // Save 1-Minute Story Card Handler
  const handleSaveStoryCard = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!storyTitle || !storyAudioBlob) {
      alert('ပုံပြင် ခေါင်းစဉ်နှင့် အသံသွင်းယူမှု လိုအပ်ပါသည် (Title and recording required)');
      return;
    }

    const reader = new FileReader();
    reader.onloadend = async () => {
      const audioBase64 = reader.result as string;
      const storyCard: CustomCardData = {
        user_id: user.id,
        category: 'shortcut',
        burmese: storyTitle,
        englishMeaning: `Mom's 1-Min Story (${storySeconds}s)`,
        emoji: '📖',
        audio_url: audioBase64,
        card_type: 'story_1min',
      };

      try {
        const saved = await saveCustomCard(storyCard);
        setCustomCards(prev => [...prev, saved]);
        setCardSuccessMsg('မေမေ့ပုံပြင်ကတ် သိမ်းဆည်းပြီးပါပြီ (Mom\'s story card saved!)');
        setStoryTitle('');
        setStoryAudioBlob(null);
        setStorySeconds(0);
        setTimeout(() => setCardSuccessMsg(''), 3000);
      } catch (err) {
        alert('ပုံပြင် သိမ်းဆည်းမှု မအောင်မြင်ပါ');
      }
    };
    reader.readAsDataURL(storyAudioBlob);
  };

  // Change Password Handler
  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setPasswordMsg(null);

    if (newPassword.length < 8) {
      setPasswordMsg({ type: 'error', text: 'စကားဝှက်သည် အနည်းဆုံး ၈ လုံး ရှိရပါမည် (Password must be at least 8 chars)' });
      return;
    }

    if (newPassword !== confirmPassword) {
      setPasswordMsg({ type: 'error', text: 'စကားဝှက်များ တူညီမှုမရှိပါ (Passwords do not match)' });
      return;
    }

    setPasswordLoading(true);
    try {
      await changePassword(user.id, newPassword);
      setPasswordMsg({ type: 'success', text: 'စကားဝှက် အောင်မြင်စွာ ပြောင်းလဲပြီးပါပြီ (Password updated successfully!)' });
      setNewPassword('');
      setConfirmPassword('');
    } catch (err: any) {
      setPasswordMsg({ type: 'error', text: err.message || 'စကားဝှက် ပြောင်းလဲမှု မအောင်မြင်ပါ' });
    } finally {
      setPasswordLoading(false);
    }
  };

  return (
    <div className="portal-space-container">



      {/* ── RESPONSIVE SIDEBAR ── */}
      <aside className={`portal-sidebar ${sidebarOpen ? 'open' : ''}`}>
        {/* Sidebar Header */}
        <div style={{ padding: '20px 18px', borderBottom: '1px solid rgba(102, 126, 234, 0.1)', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px', minWidth: 0 }}>
            <div style={{ width: '40px', height: '40px', flexShrink: 0, background: 'linear-gradient(135deg, #667eea, #764ba2)', borderRadius: '12px', display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#FFF', boxShadow: '0 4px 12px rgba(102, 126, 234, 0.25)' }}>
              <ShieldCheck size={24} />
            </div>
            <div style={{ minWidth: 0 }}>
              <div style={{ fontWeight: 800, fontSize: '0.95rem', color: '#000000' }}>မိဘ/ဆရာမ ပြင်ဆင်ရန်</div>
              <div style={{ fontSize: '0.75rem', color: '#667eea' }}>မိဘ ထိန်းချုပ်ခန်း</div>
            </div>
          </div>
          <button
            className="portal-sidebar-close"
            onClick={() => setSidebarOpen(false)}
            aria-label="Close sidebar"
          >
            <X size={20} />
          </button>
        </div>

        {/* User Badge */}
        <div style={{ margin: '16px 16px 8px', padding: '12px 14px', background: '#F9FAFB', borderRadius: '14px', display: 'flex', alignItems: 'center', gap: '10px', border: '1px solid rgba(102, 126, 234, 0.1)' }}>
          <div style={{ width: '36px', height: '36px', background: 'linear-gradient(135deg, #667eea, #764ba2)', borderRadius: '50%', display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#FFF', fontWeight: 800, boxShadow: '0 3px 10px rgba(102, 126, 234, 0.2)' }}>
            {user.username.charAt(0).toUpperCase()}
          </div>
          <div style={{ flex: 1, overflow: 'hidden' }}>
            <div style={{ fontSize: '0.88rem', fontWeight: 700, color: '#000000', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
              {user.username}
            </div>
            <div style={{ fontSize: '0.72rem', color: '#667eea', fontWeight: 600 }}>
              ✓ ဝင်ရောက်ပြီး ({user.role})
            </div>
          </div>
        </div>

        {/* Sidebar Nav Items */}
        <nav style={{ flex: 1, padding: '16px 12px', display: 'flex', flexDirection: 'column', gap: '6px' }}>
          <button
            onClick={() => { setActiveTab('library'); setSidebarOpen(false); }}
            style={{
              display: 'flex', alignItems: 'center', gap: '12px', padding: '12px 16px', borderRadius: '14px', border: '1px solid transparent',
              background: activeTab === 'library' ? '#F5F3FF' : 'transparent',
              borderColor: activeTab === 'library' ? '#667eea' : 'transparent',
              color: activeTab === 'library' ? '#000000' : '#667eea', fontWeight: 700, fontSize: '0.9rem', cursor: 'pointer', textAlign: 'left', transition: 'all 0.2s'
            }}
          >
            <LayoutDashboard size={20} />
            ကတ် စာကြည့်တိုက်
          </button>

          <button
            onClick={() => { setActiveTab('add_card'); setSidebarOpen(false); }}
            style={{
              display: 'flex', alignItems: 'center', gap: '12px', padding: '12px 16px', borderRadius: '14px', border: '1px solid transparent',
              background: activeTab === 'add_card' ? '#F5F3FF' : 'transparent',
              borderColor: activeTab === 'add_card' ? '#667eea' : 'transparent',
              color: activeTab === 'add_card' ? '#000000' : '#667eea', fontWeight: 700, fontSize: '0.9rem', cursor: 'pointer', textAlign: 'left', transition: 'all 0.2s'
            }}
          >
            <PlusCircle size={20} />
            ကတ်အသစ် ဖန်တီးမည်
          </button>

          <button
            onClick={() => { setActiveTab('story_studio'); setSidebarOpen(false); }}
            style={{
              display: 'flex', alignItems: 'center', gap: '12px', padding: '12px 16px', borderRadius: '14px', border: '1px solid transparent',
              background: activeTab === 'story_studio' ? '#F5F3FF' : 'transparent',
              borderColor: activeTab === 'story_studio' ? '#667eea' : 'transparent',
              color: activeTab === 'story_studio' ? '#000000' : '#667eea', fontWeight: 700, fontSize: '0.9rem', cursor: 'pointer', textAlign: 'left', transition: 'all 0.2s'
            }}
          >
            <BookOpen size={20} />
            မေမေ့ပုံပြင် ၁ မိနစ်
          </button>

          <button
            onClick={() => { setActiveTab('analytics'); setSidebarOpen(false); }}
            style={{
              display: 'flex', alignItems: 'center', gap: '12px', padding: '12px 16px', borderRadius: '14px', border: '1px solid transparent',
              background: activeTab === 'analytics' ? '#F5F3FF' : 'transparent',
              borderColor: activeTab === 'analytics' ? '#667eea' : 'transparent',
              color: activeTab === 'analytics' ? '#000000' : '#667eea', fontWeight: 700, fontSize: '0.9rem', cursor: 'pointer', textAlign: 'left', transition: 'all 0.2s'
            }}
          >
            <BarChart3 size={20} />
            အချက်အလက် စာရင်း
          </button>

          <button
            onClick={() => { setActiveTab('settings'); setSidebarOpen(false); }}
            style={{
              display: 'flex', alignItems: 'center', gap: '12px', padding: '12px 16px', borderRadius: '14px', border: '1px solid transparent',
              background: activeTab === 'settings' ? '#F5F3FF' : 'transparent',
              borderColor: activeTab === 'settings' ? '#667eea' : 'transparent',
              color: activeTab === 'settings' ? '#000000' : '#667eea', fontWeight: 700, fontSize: '0.9rem', cursor: 'pointer', textAlign: 'left', transition: 'all 0.2s'
            }}
          >
            <Settings size={20} />
            ဆက်တင် / စကားဝှက်
          </button>
        </nav>

        {/* Footer Actions */}
        <div style={{ padding: '16px', borderTop: '1px solid rgba(102, 126, 234, 0.1)', display: 'flex', flexDirection: 'column', gap: '8px' }}>
          <button
            onClick={onExit}
            style={{ width: '100%', padding: '10px 14px', borderRadius: '12px', background: '#F9FAFB', color: '#000000', border: '1px solid rgba(102, 126, 234, 0.15)', fontWeight: 700, fontSize: '0.85rem', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '8px', transition: 'all 0.2s' }}
          >
            ကလေးမုဒ် သို့ ပြန်သွားမည်
          </button>

          <button
            onClick={onLogout}
            style={{ width: '100%', padding: '10px 14px', borderRadius: '12px', background: 'rgba(239,68,68,0.15)', color: '#f87171', border: '1px solid rgba(239,68,68,0.2)', fontWeight: 700, fontSize: '0.85rem', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '8px', transition: 'all 0.2s' }}
          >
            <LogOut size={16} />
            အကောင့်ထွက်မည်
          </button>
        </div>
      </aside>

      {/* Backdrop for Mobile Sidebar */}
      {sidebarOpen && (
        <div
          className="portal-backdrop"
          onClick={() => setSidebarOpen(false)}
        />
      )}

      {/* ── MAIN CONTENT AREA (SCROLLABLE FIX) ── */}
      <main className="portal-main-content">

        {/* Top Bar for Mobile Menu Toggle */}
        <div className="portal-topbar">
          <div className="portal-topbar-left">
            <button
              className="portal-mobile-toggle"
              onClick={() => setSidebarOpen(true)}
              aria-label="Open navigation"
            >
              <Menu size={20} />
            </button>
            <h1 className="portal-page-title">
              {activeTab === 'library' && 'ကတ် စာကြည့်တိုက်'}
              {activeTab === 'add_card' && 'ကတ်အသစ် ဖန်တီးရန်'}
              {activeTab === 'story_studio' && 'မေမေ့ ၁ မိနစ် ပုံပြင်ခန်း'}
              {activeTab === 'analytics' && 'ကလေး၏ စကားပြော အချက်အလက်'}
              {activeTab === 'settings' && 'ဆက်တင်များနှင့် ပရိုဖိုင်'}
            </h1>
          </div>

          <button className="portal-exit-btn" onClick={onExit}>
            ကလေးမုဒ် ▶
          </button>
        </div>

        {cardSuccessMsg && (
          <div style={{ background: '#ECFDF5', border: '1px solid rgba(16, 185, 129, 0.2)', color: '#059669', padding: '12px 18px', borderRadius: '14px', fontWeight: 700, marginBottom: '20px', display: 'flex', alignItems: 'center', gap: '8px' }}>
            <Check size={18} /> {cardSuccessMsg}
          </div>
        )}

        {/* ── TAB 1: CARD LIBRARY (WITH EDIT & DELETE ACTIONS) ── */}
        {activeTab === 'library' && (
          <div>
            <div className="portal-library-header">
              <p style={{ fontSize: '0.88rem', color: '#667eea' }}>
                စုစုပေါင်း ကတ်များ: <b>{defaultIcons.length + nonStoryCustomCards.length}</b> (မူလ: {defaultIcons.length}, မိဘဖန်တီး: {nonStoryCustomCards.length})
              </p>
              <button onClick={() => setActiveTab('add_card')} style={{ padding: '9px 14px', borderRadius: '12px', background: 'linear-gradient(135deg, #667eea, #764ba2)', color: '#FFF', border: 'none', fontWeight: 700, cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '6px', boxShadow: '0 4px 12px rgba(102, 126, 234, 0.25)', whiteSpace: 'nowrap' }}>
                <PlusCircle size={16} /> ကတ်အသစ် ထည့်မည်
              </button>
            </div>

            {/* Custom Created Cards with Edit & Delete */}
            {nonStoryCustomCards.length > 0 && (
              <div style={{ marginBottom: '28px' }}>
                <h3 style={{ fontSize: '1.05rem', fontWeight: 800, color: '#000000', marginBottom: '12px', display: 'flex', alignItems: 'center', gap: '8px' }}>
                  <Sparkles size={18} color="#667eea" /> မိဘများ ဖန်တီးထားသော ကတ်များ
                </h3>
                <div className="portal-card-grid">
                  {nonStoryCustomCards.map((c, i) => (
                    <div key={c.id} className="portal-grid-card" style={{ animationDelay: `${i * 0.05}s` }}>

                      {/* Action buttons (Edit & Delete) */}
                      <div style={{ position: 'absolute', top: '6px', right: '6px', display: 'flex', gap: '4px' }}>
                        <button
                          onClick={() => setEditingCard(c)}
                          title="Edit Card"
                          style={{ padding: '4px', borderRadius: '6px', border: 'none', background: 'rgba(102, 126, 234, 0.15)', color: '#667eea', cursor: 'pointer' }}
                        >
                          <Edit3 size={14} />
                        </button>
                        <button
                          onClick={() => handleDeleteCard(c.id)}
                          title="Delete Card"
                          style={{ padding: '4px', borderRadius: '6px', border: 'none', background: '#FEF2F2', color: '#EF4444', cursor: 'pointer' }}
                        >
                          <Trash2 size={14} />
                        </button>
                      </div>

                      {c.image_url ? (
                        <img src={c.image_url} alt={c.burmese} style={{ width: '52px', height: '52px', objectFit: 'cover', borderRadius: '12px', marginTop: '8px' }} />
                      ) : (
                        <div style={{ fontSize: '2.5rem', marginTop: '6px' }}>{c.emoji || '⭐'}</div>
                      )}

                      <div style={{ fontSize: '0.9rem', fontWeight: 800, color: '#000000', marginTop: '6px' }}>{c.burmese}</div>
                      <div style={{ fontSize: '0.75rem', color: '#667eea' }}>{c.englishMeaning}</div>

                      <div style={{ marginTop: '8px', fontSize: '0.68rem', padding: '2px 8px', borderRadius: '10px', background: '#F5F3FF', color: '#667eea', fontWeight: 700 }}>
                        အမျိုးအစား: {c.category}
                      </div>

                      {c.audio_url && (
                        <span style={{ marginTop: '4px', fontSize: '0.68rem', background: '#ECFDF5', color: '#059669', padding: '2px 6px', borderRadius: '8px', fontWeight: 700 }}>
                          မိခင်အသံ
                        </span>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Admin DB Photo Cards */}
            <h3 style={{ fontSize: '1.05rem', fontWeight: 800, color: '#000000', marginBottom: '12px' }}>
              မူလ ဓာတ်ပုံ ကတ်များ (Default Photo Cards)
            </h3>
            <div className="portal-card-grid">
              {defaultIcons.map((icon, i) => (
                <div key={icon.id} className="portal-grid-card" style={{ animationDelay: `${i * 0.04}s` }}>
                  {icon.image_url?.startsWith('http') ? (
                    <img src={icon.image_url} alt={icon.label_my} style={{ width: '56px', height: '56px', objectFit: 'contain', borderRadius: '12px' }} />
                  ) : (
                    <div style={{ fontSize: '2.4rem' }}>{icon.image_url || '⭐'}</div>
                  )}
                  <div style={{ fontSize: '0.9rem', fontWeight: 800, color: '#000000', marginTop: '6px' }}>{icon.label_my}</div>
                  <div style={{ fontSize: '0.75rem', color: '#667eea' }}>{icon.label_en}</div>
                  <div style={{ marginTop: '6px', fontSize: '0.68rem', padding: '2px 8px', borderRadius: '10px', background: '#F5F3FF', color: '#667eea', fontWeight: 700 }}>
                    အမျိုးအစား: {icon.category_id}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* ── EDIT CARD MODAL DIALOG ── */}
        {editingCard && (
          <div className="modal-overlay" style={{ zIndex: 1200 }}>
            <div className="portal-modal" style={{ maxWidth: '480px', width: '92%', borderRadius: '20px', padding: '24px' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '12px', marginBottom: '16px', width: '100%' }}>
                <h3 style={{ fontSize: '1.05rem', fontWeight: 800, color: '#000000', display: 'flex', alignItems: 'center', gap: '8px', textAlign: 'left' }}>
                  <Edit3 size={20} color="#667eea" /> ကတ် ပြင်ဆင်ရန် (Edit Card)
                </h3>
                <button onClick={() => setEditingCard(null)} style={{ border: 'none', background: '#F3F4F6', borderRadius: '50%', width: '32px', height: '32px', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0, cursor: 'pointer', color: '#6B7280' }} aria-label="Close"><X size={18} /></button>
              </div>

              <form onSubmit={handleUpdateCardSubmit} style={{ display: 'flex', flexDirection: 'column', gap: '14px', width: '100%', textAlign: 'left' }}>
                <div>
                  <label style={{ fontSize: '0.8rem', fontWeight: 700, color: '#6B7280', display: 'block', marginBottom: '4px' }}>
                    မြန်မာ စာသား (Burmese Text)
                  </label>
                  <input
                    type="text"
                    value={editingCard.burmese}
                    onChange={e => setEditingCard({ ...editingCard, burmese: e.target.value })}
                    style={{ width: '100%', padding: '10px 12px', borderRadius: '10px', border: '1px solid rgba(102, 126, 234, 0.15)', background: '#F9FAFB', color: '#000000' }}
                    required
                  />
                </div>

                <div>
                    <label style={{ fontSize: '0.8rem', fontWeight: 700, color: '#6B7280', display: 'block', marginBottom: '4px' }}>
                      English Meaning
                    </label>
                  <input
                    type="text"
                    value={editingCard.englishMeaning}
                    onChange={e => setEditingCard({ ...editingCard, englishMeaning: e.target.value })}
                    style={{ width: '100%', padding: '10px 12px', borderRadius: '10px', border: '1px solid rgba(102, 126, 234, 0.15)', background: '#F9FAFB', color: '#000000' }}
                  />
                </div>

                <div>
                  <label style={{ fontSize: '0.8rem', fontWeight: 700, color: '#6B7280', display: 'block', marginBottom: '4px' }}>
                    အမျိုးအစား (Category)
                  </label>
                  <select
                    value={editingCard.category}
                    onChange={e => setEditingCard({ ...editingCard, category: e.target.value })}
                    style={{ width: '100%', padding: '10px 12px', borderRadius: '10px', border: '1px solid rgba(102, 126, 234, 0.15)', background: '#F9FAFB', color: '#000000' }}
                  >
                    <option value="subject">Subject (လူများ / အကောင်များ)</option>
                    <option value="verb">Verb (လုပ်ဆောင်ချက် / ကြိယာ)</option>
                    <option value="object">Food / Snacks (အစားအစာ / မုန့်)</option>
                    <option value="drinks">Drinks (သောက်စရာများ)</option>
                    <option value="location">Location (နေရာများ)</option>
                    <option value="feeling">Feeling (ခံစားချက်များ)</option>
                    <option value="shortcut">အတိုကောက် / အရေးပေါ် (Shortcut / Emergency)</option>
                  </select>
                </div>

                <div>
                  <label style={{ fontSize: '0.8rem', fontWeight: 700, color: '#6B7280', display: 'block', marginBottom: '4px' }}>
                    Emoji
                  </label>
                  <input
                    type="text"
                    value={editingCard.emoji || ''}
                    onChange={e => setEditingCard({ ...editingCard, emoji: e.target.value })}
                    style={{ width: '100%', padding: '10px 12px', borderRadius: '10px', border: '1px solid rgba(102, 126, 234, 0.15)', fontSize: '1.2rem', textAlign: 'center', background: '#F9FAFB', color: '#000000' }}
                  />
                </div>

                <div style={{ display: 'flex', gap: '10px', marginTop: '10px' }}>
                  <button type="button" onClick={() => setEditingCard(null)} style={{ flex: 1, padding: '10px', borderRadius: '10px', background: 'rgba(100, 116, 139, 0.2)', border: '1px solid rgba(100, 116, 139, 0.3)', color: '#6B7280', fontWeight: 700, cursor: 'pointer' }}>
                    မလုပ်တော့ပါ (Cancel)
                  </button>
                  <button type="submit" style={{ flex: 1, padding: '10px', borderRadius: '10px', background: 'linear-gradient(135deg, #667eea, #764ba2)', color: '#FFF', border: 'none', fontWeight: 700, cursor: 'pointer', boxShadow: '0 4px 12px rgba(102, 126, 234, 0.25)' }}>
                    ပြင်ဆင်မှု သိမ်းမည် (Save)
                  </button>
                </div>
              </form>
            </div>
          </div>
        )}

        {/* ── TAB 2: ADD NEW CARD (Options 1 & 2) ── */}
        {activeTab === 'add_card' && (
          <div className="portal-panel">
            <h2 style={{ fontSize: '1.15rem', fontWeight: 800, color: '#000000', marginBottom: '16px' }}>
              ကတ်အသစ် ဖန်တီးရန် စတူဒီယို (Custom Card Studio)
            </h2>

            <form onSubmit={handleSaveCard} style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
              {/* Category */}
              <div>
                <label style={{ fontSize: '0.85rem', fontWeight: 700, color: '#6B7280', display: 'block', marginBottom: '6px' }}>
                  ၁။ ကတ်အမျိုးအစား ရွေးချယ်ပါ (Select Category)
                </label>
                <select
                  value={cardCategory}
                  onChange={e => setCardCategory(e.target.value)}
                  style={{ width: '100%', padding: '10px 14px', borderRadius: '12px', border: '1px solid rgba(102, 126, 234, 0.15)', fontSize: '0.9rem', background: '#F9FAFB', color: '#000000', fontWeight: 700 }}
                >
                  <option value="subject">လူများ / အကောင်များ (Subject / People)</option>
                  <option value="object">အစားအစာ / မုန့် (Food & Snacks)</option>
                  <option value="drinks">သောက်စရာများ (Drinks)</option>
                  <option value="feeling">ခံစားချက်များ (Feelings)</option>
                  <option value="action">လှုပ်ရှားမှုများ (Activities)</option>
                  <option value="location">နေရာများ (Places / Locations)</option>
                  <option value="verb">ကြိယာများ (Verbs)</option>
                  <option value="shortcut">အတိုကောက် / ခဏခဏပြောတာ (Shortcuts)</option>
                </select>
              </div>

              {/* Burmese Text & English */}
              <div className="portal-form-row">
                <div style={{ flex: 1 }}>
                  <label style={{ fontSize: '0.85rem', fontWeight: 700, color: '#6B7280', display: 'block', marginBottom: '6px' }}>
                    ၂။ မြန်မာစာသား (Burmese Label)
                  </label>
                  <input
                    type="text"
                    placeholder="ဥပမာ - ရေခဲမုန့်"
                    value={cardBurmese}
                    onChange={e => setCardBurmese(e.target.value)}
                    style={{ width: '100%', padding: '10px 14px', borderRadius: '12px', border: '1px solid rgba(102, 126, 234, 0.15)', fontSize: '0.9rem', background: '#F9FAFB', color: '#000000' }}
                    required
                  />
                </div>
                <div style={{ flex: 1 }}>
                  <label style={{ fontSize: '0.85rem', fontWeight: 700, color: '#6B7280', display: 'block', marginBottom: '6px' }}>
                    English Meaning
                  </label>
                  <input
                    type="text"
                    placeholder="e.g. ice cream"
                    value={cardEnglish}
                    onChange={e => setCardEnglish(e.target.value)}
                    style={{ width: '100%', padding: '10px 14px', borderRadius: '12px', border: '1px solid rgba(102, 126, 234, 0.15)', fontSize: '0.9rem', background: '#F9FAFB', color: '#000000' }}
                  />
                </div>
              </div>

              {/* Media Option: Emoji or Photo Upload */}
              <div>
                <label style={{ fontSize: '0.85rem', fontWeight: 700, color: '#6B7280', display: 'block', marginBottom: '6px' }}>
                  ၃။ ရုပ်ပုံ သို့မဟုတ် အီမိုဂျီ ရွေးပါ (Media Option)
                </label>
                <div className="portal-toggle-row">
                  <button
                    type="button"
                    onClick={() => setCardMediaMode('emoji')}
                    style={{ flex: 1, padding: '10px', borderRadius: '12px', border: '1px solid rgba(102, 126, 234, 0.15)', background: cardMediaMode === 'emoji' ? '#F5F3FF' : '#F9FAFB', color: cardMediaMode === 'emoji' ? '#667eea' : '#6B7280', fontWeight: 700, cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '6px' }}
                  >
                    <Smile size={18} /> Emoji (အီမိုဂျီ)
                  </button>
                  <button
                    type="button"
                    onClick={() => setCardMediaMode('photo')}
                    style={{ flex: 1, padding: '10px', borderRadius: '12px', border: '1px solid rgba(102, 126, 234, 0.15)', background: cardMediaMode === 'photo' ? '#F5F3FF' : '#F9FAFB', color: cardMediaMode === 'photo' ? '#667eea' : '#6B7280', fontWeight: 700, cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '6px' }}
                  >
                    <ImageIcon size={18} /> Photo Upload (ဓာတ်ပုံ)
                  </button>
                </div>

                {cardMediaMode === 'emoji' ? (
                  <input
                    type="text"
                    placeholder="Emoji ထည့်ပါ"
                    value={cardEmoji}
                    onChange={e => setCardEmoji(e.target.value)}
                    style={{ width: '100%', padding: '10px 14px', borderRadius: '12px', border: '1px solid rgba(102, 126, 234, 0.15)', fontSize: '1.2rem', textAlign: 'center', background: '#F9FAFB', color: '#000000' }}
                  />
                ) : (
                  <div>
                    <input type="file" accept="image/*" onChange={handlePhotoUpload} style={{ display: 'none' }} id="photo-upload-input" />
                    <label
                      htmlFor="photo-upload-input"
                      style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', padding: '20px', border: '2px dashed rgba(102, 126, 234, 0.2)', borderRadius: '14px', cursor: 'pointer', background: '#F3F4F6' }}
                    >
                      <Upload size={24} color="#667eea" />
                      <span style={{ fontSize: '0.85rem', fontWeight: 700, color: '#667eea', marginTop: '6px' }}>
                        {cardPhotoUrl ? 'ဓာတ်ပုံ အဆင်သင့်ဖြစ်ပါပြီ (Change Photo)' : 'မိမိဖုန်း/ကွန်ပျူတာမှ ဓာတ်ပုံ တင်ရန် (Upload Photo)'}
                      </span>
                    </label>
                    {cardPhotoUrl && (
                      <div style={{ marginTop: '10px', textAlign: 'center' }}>
                        <img src={cardPhotoUrl} alt="Preview" style={{ width: '80px', height: '80px', objectFit: 'cover', borderRadius: '12px', border: '2px solid #667eea' }} />
                      </div>
                    )}
                  </div>
                )}
              </div>

              {/* Audio Option: AI Speech vs Custom Voice Recorder */}
              <div>
                <label style={{ fontSize: '0.85rem', fontWeight: 700, color: '#6B7280', display: 'block', marginBottom: '6px' }}>
                  ၄။ အသံစနစ် ရွေးချယ်ပါ (Speech Option)
                </label>
                <div className="portal-toggle-row">
                  <button
                    type="button"
                    onClick={() => setCardAudioMode('ai_speech')}
                    style={{ flex: 1, padding: '10px', borderRadius: '12px', border: '1px solid rgba(102, 126, 234, 0.15)', background: cardAudioMode === 'ai_speech' ? '#ECFDF5' : '#F9FAFB', color: cardAudioMode === 'ai_speech' ? '#059669' : '#6B7280', fontWeight: 700, cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '6px' }}
                  >
                    <Volume2 size={18} /> AI အသံ
                  </button>
                  <button
                    type="button"
                    onClick={() => setCardAudioMode('custom_voice')}
                    style={{ flex: 1, padding: '10px', borderRadius: '12px', border: '1px solid rgba(102, 126, 234, 0.15)', background: cardAudioMode === 'custom_voice' ? '#ECFDF5' : '#F9FAFB', color: cardAudioMode === 'custom_voice' ? '#059669' : '#6B7280', fontWeight: 700, cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '6px' }}
                  >
                    <Mic size={18} /> မိခင်အသံသွင်းမည်
                  </button>
                </div>

                {cardAudioMode === 'custom_voice' && (
                  <div style={{ background: '#F3F4F6', padding: '16px', borderRadius: '14px', border: '1px solid rgba(102, 126, 234, 0.15)', textAlign: 'center' }}>
                    {!isRecording ? (
                      <button
                        type="button"
                        onClick={startRecordingVoice}
                        style={{ padding: '10px 20px', borderRadius: '30px', background: '#EF4444', color: '#FFF', border: 'none', fontWeight: 800, cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: '8px', boxShadow: '0 4px 12px rgba(239,68,68,0.3)', maxWidth: '100%' }}
                      >
                        <Mic size={18} /> မိခင်အသံ သွင်းမည် (Record Voice)
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={stopRecordingVoice}
                        style={{ padding: '10px 20px', borderRadius: '30px', background: '#FFFFFF', color: '#1F2937', border: '2px solid #EF4444', fontWeight: 800, cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: '8px', boxShadow: '0 2px 8px rgba(0, 0, 0, 0.08)' }}
                      >
                        <Square size={18} color="#EF4444" /> ရပ်မည် ({recordingSeconds}s)
                      </button>
                    )}

                    {recordedPreviewUrl && (
                      <div style={{ marginTop: '12px', display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'center', gap: '10px' }}>
                        <audio src={recordedPreviewUrl} controls style={{ height: '36px', maxWidth: '100%' }} />
                        <span style={{ fontSize: '0.8rem', color: '#10B981', fontWeight: 700 }}>✓ Voice Recorded</span>
                      </div>
                    )}
                  </div>
                )}
              </div>

              {/* Submit Button */}
              <button
                type="submit"
                style={{ marginTop: '10px', width: '100%', padding: '14px', borderRadius: '14px', background: 'linear-gradient(135deg, #667eea, #764ba2)', color: '#FFF', border: 'none', fontWeight: 800, fontSize: '0.95rem', cursor: 'pointer', boxShadow: '0 4px 14px rgba(102, 126, 234, 0.25)' }}
              >
                ကတ်အသစ် သိမ်းဆည်းမည် (Save Custom Card)
              </button>
            </form>
          </div>
        )}

        {/* ── TAB 3: MOM'S 1-MINUTE STORY STUDIO (Option 3) ── */}
        {activeTab === 'story_studio' && (
          <div className="portal-panel">
            <h2 style={{ fontSize: '1.15rem', fontWeight: 800, color: '#000000', marginBottom: '8px', display: 'flex', alignItems: 'center', gap: '8px' }}>
              <BookOpen size={22} color="#667eea" /> မေမေ့ ၁ မိနစ် ပုံပြင် အသံလွှင့်ခန်း (Mom's 1-Min Story Studio)
            </h2>
            <p style={{ fontSize: '0.85rem', color: '#667eea', marginBottom: '20px' }}>
              ကလေးငယ်များ ညအိပ်ရာဝင် သို့မဟုတ် စိတ်ငြိမ်စေရန် မေမေ့အသံဖြင့် ၁ မိနစ်စာ ပုံပြင်ပြောပြပေးသော အသံကတ် ဖန်တီးပါ
            </p>

            <form onSubmit={handleSaveStoryCard} style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
              <div>
                <label style={{ fontSize: '0.85rem', fontWeight: 700, color: '#6B7280', display: 'block', marginBottom: '6px' }}>
                  ပုံပြင် ခေါင်းစဉ် (Story Title)
                </label>
                <input
                  type="text"
                  placeholder="ဥပမာ - ရွှေယုန်နဲ့ လိပ် ပုံပြင်"
                  value={storyTitle}
                  onChange={e => setStoryTitle(e.target.value)}
                  style={{ width: '100%', padding: '12px 14px', borderRadius: '12px', border: '1px solid rgba(102, 126, 234, 0.15)', fontSize: '0.95rem', background: '#F9FAFB', color: '#000000' }}
                  required
                />
              </div>

              <div style={{ background: '#F3F4F6', padding: '24px', borderRadius: '16px', border: '1px solid rgba(102, 126, 234, 0.15)', textAlign: 'center' }}>
                {!storyRecording ? (
                  <button
                    type="button"
                    onClick={startStoryRecording}
                    style={{ padding: '14px 28px', borderRadius: '30px', background: 'linear-gradient(135deg, #EF4444, #DC2626)', color: '#FFF', border: 'none', fontWeight: 800, fontSize: '1rem', cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: '10px', boxShadow: '0 6px 18px rgba(239,68,68,0.35)' }}
                  >
                    <Mic size={22} /> ပုံပြင် အသံ စတင်သွင်းမည် 
                  </button>
                ) : (
                  <div>
                    <div style={{ fontSize: '1.8rem', fontWeight: 900, color: '#EF4444', marginBottom: '10px' }}>
                      🔴 {storySeconds} / 60 စက္ကန့်
                    </div>
                    <button
                      type="button"
                      onClick={stopStoryRecording}
                      style={{ padding: '12px 24px', borderRadius: '30px', background: '#FFFFFF', color: '#1F2937', border: '2px solid #EF4444', fontWeight: 800, cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: '8px', boxShadow: '0 2px 8px rgba(0, 0, 0, 0.08)' }}
                    >
                      <Square size={18} color="#EF4444" /> အသံသွင်းယူမှု ရပ်မည် 
                    </button>
                  </div>
                )}

                {storyPreviewUrl && (
                  <div style={{ marginTop: '16px', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '10px' }}>
                    <audio src={storyPreviewUrl} controls style={{ width: '100%', maxWidth: '360px' }} />
                    <span style={{ fontSize: '0.85rem', color: '#10B981', fontWeight: 700 }}>✓ ပုံပြင်အသံ သွင်းယူပြီးပါပြီ ({storySeconds} စက္ကန့်)</span>
                  </div>
                )}
              </div>

              <button
                type="submit"
                style={{ width: '100%', padding: '14px', borderRadius: '14px', background: 'linear-gradient(135deg, #667eea, #764ba2)', color: '#FFF', border: 'none', fontWeight: 800, fontSize: '0.95rem', cursor: 'pointer', boxShadow: '0 4px 14px rgba(102, 126, 234, 0.25)' }}
              >
                မေမေ့ပုံပြင်ကတ် သိမ်းဆည်းမည် (Save Story Card)
              </button>
            </form>

            {/* Saved Stories List */}
            {storyCards.length > 0 && (
              <div style={{ marginTop: '24px', paddingTop: '20px', borderTop: '1px solid rgba(102, 126, 234, 0.15)' }}>
                <h3 style={{ fontSize: '1rem', fontWeight: 800, color: '#1F2937', marginBottom: '12px' }}>
                  သိမ်းဆည်းထားသော ပုံပြင်များ ({storyCards.length})
                </h3>
                <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                  {storyCards.map((story) => {
                    const isBuiltIn = Boolean(story.id?.startsWith('story_'));
                    const isPlaying = playingStoryId === story.id;
                    return (
                      <div
                        key={story.id}
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          gap: '10px',
                          padding: '12px 14px',
                          borderRadius: '14px',
                          background: isPlaying ? '#F5F3FF' : '#FFFFFF',
                          border: isPlaying ? '2px solid #667eea' : '1px solid rgba(102, 126, 234, 0.15)',
                        }}
                      >
                        <div style={{ display: 'flex', alignItems: 'center', gap: '10px', minWidth: 0, flex: 1 }}>
                          <span style={{ fontSize: '1.5rem', flexShrink: 0 }}>{story.emoji || '📖'}</span>
                          <div style={{ minWidth: 0 }}>
                            <div style={{ fontWeight: 800, fontSize: '0.95rem', color: '#1F2937', wordBreak: 'break-word' }}>{story.burmese}</div>
                            <div style={{ fontSize: '0.75rem', color: '#667eea' }}>{story.englishMeaning}</div>
                          </div>
                        </div>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexShrink: 0 }}>
                          <button
                            type="button"
                            onClick={() => {
                              if (isPlaying) {
                                stopTTS();
                                setPlayingStoryId(null);
                                return;
                              }
                              const id = story.id || null;
                              setPlayingStoryId(id);
                              playTTS(story.burmese, story.audio_url, () => {
                                setPlayingStoryId((curr) => (curr === id ? null : curr));
                              });
                            }}
                            title={isPlaying ? 'Stop' : 'Play'}
                            style={{ width: '36px', height: '36px', borderRadius: '50%', border: 'none', background: 'rgba(102, 126, 234, 0.12)', color: '#667eea', display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer' }}
                          >
                            {isPlaying ? <Square size={15} fill="#667eea" /> : <Play size={16} fill="#667eea" />}
                          </button>
                          {!isBuiltIn && (
                            <button
                              type="button"
                              onClick={() => handleDeleteCard(story.id)}
                              title="Delete Story"
                              style={{ width: '36px', height: '36px', borderRadius: '50%', border: 'none', background: '#FEF2F2', color: '#EF4444', display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer' }}
                            >
                              <Trash2 size={15} />
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        )}

        {/* ── TAB 4: ANALYTICS BOARD ── */}
        {activeTab === 'analytics' && (
          <AnalyticsBoard userId={user.id} childNickname={user.child_nickname} />
        )}

        {/* ── TAB 5: SETTINGS & PROFILE ── */}
        {activeTab === 'settings' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '20px', maxWidth: '640px' }}>
            {/* Profile Info */}
            <div style={{ background: '#FFF9E6', borderRadius: '20px', padding: '20px', border: '2px solid rgba(102, 126, 234, 0.12)' }}>
              <h3 style={{ fontSize: '1.05rem', fontWeight: 800, color: '#000000', marginBottom: '14px', display: 'flex', alignItems: 'center', gap: '8px' }}>
                <User size={20} color="#667eea" /> အသုံးပြုသူ ပရိုဖိုင် (Profile Details)
              </h3>
              <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', fontSize: '0.9rem', color: '#6B7280' }}>
                <div><b>အသုံးပြုသူအမည် (Username):</b> {user.username}</div>
                <div><b>အခန်းကဏ္ဍ (Role):</b> {user.role}</div>
                {user.child_nickname && (
                  <div><b>ကလေး၏ အမည် (Child Nickname):</b> {user.child_nickname}</div>
                )}
                {user.child_gender && (
                  <div><b>ကျား/မ (Gender):</b> {user.child_gender}</div>
                )}
                {user.child_birth_year && (
                  <div><b>မွေးသက္ကရာဇ် (Birth Year):</b> {user.child_birth_year}</div>
                )}
                <div><b>အသုံးပြုသူ ID:</b> <code>{user.id}</code></div>
                <div><b>အကောင့်အခြေအနေ:</b> <span style={{ color: '#10B981', fontWeight: 700 }}>✓ Remembered (Auto-Saved)</span></div>
              </div>
            </div>

            {/* Change Password Form */}
            <div style={{ background: '#FFF9E6', borderRadius: '20px', padding: '20px', border: '2px solid rgba(102, 126, 234, 0.12)' }}>
              <h3 style={{ fontSize: '1.05rem', fontWeight: 800, color: '#000000', marginBottom: '14px', display: 'flex', alignItems: 'center', gap: '8px' }}>
                <KeyRound size={20} color="#667eea" /> စကားဝှက် ပြောင်းလဲရန် (Change Password)
              </h3>

              <form onSubmit={handleChangePassword} style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
                <div>
                  <label style={{ fontSize: '0.85rem', fontWeight: 700, color: '#6B7280', display: 'block', marginBottom: '6px' }}>
                    စကားဝှက်အသစ် (New Password - Min 8 Chars)
                  </label>
                  <input
                    type="password"
                    placeholder="••••••••"
                    value={newPassword}
                    onChange={e => setNewPassword(e.target.value)}
                    style={{ width: '100%', padding: '10px 14px', borderRadius: '12px', border: '1px solid rgba(102, 126, 234, 0.15)', fontSize: '0.95rem', background: '#F9FAFB', color: '#000000' }}
                    required
                  />
                </div>

                <div>
                  <label style={{ fontSize: '0.85rem', fontWeight: 700, color: '#6B7280', display: 'block', marginBottom: '6px' }}>
                    စကားဝှက်အသစ် အတည်ပြုပါ (Confirm New Password)
                  </label>
                  <input
                    type="password"
                    placeholder="••••••••"
                    value={confirmPassword}
                    onChange={e => setConfirmPassword(e.target.value)}
                    style={{ width: '100%', padding: '10px 14px', borderRadius: '12px', border: '1px solid rgba(102, 126, 234, 0.15)', fontSize: '0.95rem', background: '#F9FAFB', color: '#000000' }}
                    required
                  />
                </div>

                {passwordMsg && (
                  <div style={{ padding: '10px 14px', borderRadius: '12px', fontSize: '0.85rem', fontWeight: 700, background: passwordMsg.type === 'success' ? 'rgba(16, 185, 129, 0.15)' : 'rgba(239, 68, 68, 0.15)', color: passwordMsg.type === 'success' ? '#10B981' : '#fca5a5', border: passwordMsg.type === 'success' ? '1px solid rgba(52, 211, 153, 0.3)' : '1px solid rgba(252, 165, 165, 0.3)' }}>
                    {passwordMsg.text}
                  </div>
                )}

                <button
                  type="submit"
                  disabled={passwordLoading}
                  style={{ padding: '12px', borderRadius: '12px', background: 'linear-gradient(135deg, #667eea, #764ba2)', color: '#FFF', border: 'none', fontWeight: 800, fontSize: '0.9rem', cursor: 'pointer', boxShadow: '0 4px 12px rgba(102, 126, 234, 0.25)' }}
                >
                  {passwordLoading ? 'လုပ်ဆောင်နေပါသည်...' : 'စကားဝှက် ပြောင်းလဲမည် (Update Password)'}
                </button>
              </form>
            </div>
          </div>
        )}
      </main>
    </div>
  );
};
