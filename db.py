"""Supabase database client wrapper with automatic local JSON DB fallback.
Ensures registration, login, card creation, and settings work 100% reliably
both in local offline development and in cloud production with Supabase PostgreSQL.
"""
import json
import logging
import os
import sys
import uuid
from datetime import datetime

# Attempt to load .env in case Flask's load_dotenv didn't run (e.g. reloader race)
_env_path = os.path.join(os.path.dirname(os.path.abspath(__file__)), ".env")
if os.path.isfile(_env_path):
    try:
        from dotenv import load_dotenv
        load_dotenv(_env_path)
    except ImportError:
        pass

# Ensure PyPI `supabase` package is imported, not the local ./supabase folder
_cwd = os.path.abspath(os.path.dirname(__file__))
_path = [p for p in sys.path if os.path.abspath(p or ".") != _cwd]
try:
    _sys_path_old = sys.path
    sys.path = _path
    from supabase import create_client, Client
finally:
    sys.path = _sys_path_old


SUPABASE_URL = os.environ.get("SUPABASE_URL")
SUPABASE_KEY = os.environ.get("SUPABASE_KEY")

_supabase: Client | None = None
logger = logging.getLogger(__name__)

LOCAL_DB_FILE = os.path.join(os.path.dirname(__file__), "local_db.json")


def _is_valid_uuid(value: str | None) -> bool:
    if not value or not isinstance(value, str):
        return False
    try:
        uuid.UUID(value)
        return True
    except ValueError:
        return False


def get_db() -> Client | None:
    """Get the Supabase client. Returns None if credentials are missing."""
    global _supabase
    if _supabase is None:
        if not SUPABASE_URL or not SUPABASE_KEY:
            logger.info("SUPABASE_URL/SUPABASE_KEY not set — using local DB storage")
            return None
        try:
            _supabase = create_client(SUPABASE_URL, SUPABASE_KEY)
        except Exception as e:
            logger.warning("Failed to initialize Supabase client: %s", e)
            return None
    return _supabase


def _load_local_db() -> dict:
    if not os.path.exists(LOCAL_DB_FILE):
        return {
            "users": [],
            "custom_cards": [],
            "sentences": [],
            "routines": []
        }
    try:
        with open(LOCAL_DB_FILE, "r", encoding="utf-8") as f:
            return json.load(f)
    except Exception:
        return {"users": [], "custom_cards": [], "sentences": [], "routines": []}


def _save_local_db(data: dict):
    try:
        with open(LOCAL_DB_FILE, "w", encoding="utf-8") as f:
            json.dump(data, f, ensure_ascii=False, indent=2)
    except Exception as e:
        logger.error("Failed to save local_db.json: %s", e)


# ── Auth ──
def _attach_child_profile(user: dict) -> dict:
    """Attach stored child profile metadata (nickname/gender/birth_year) when not present on Supabase row."""
    merged = dict(user)
    local_data = _load_local_db()
    profiles = local_data.get("user_profiles", {})
    profile = profiles.get(str(merged.get("id", ""))) or profiles.get((merged.get("username") or "").lower())
    if not profile:
        local_user = next(
            (u for u in local_data.get("users", []) if u.get("id") == merged.get("id") or (u.get("username") or "").lower() == (merged.get("username") or "").lower()),
            None,
        )
        if local_user:
            profile = local_user
    if profile:
        for field in ("child_nickname", "child_gender", "child_birth_year"):
            if not merged.get(field) and profile.get(field):
                merged[field] = profile[field]
    return merged


def authenticate_user(username: str, password: str) -> dict | None:
    from werkzeug.security import check_password_hash
    db = get_db()
    if db is not None:
        try:
            result = db.table("users").select("*").eq("username", username).execute()
            if result.data:
                user = result.data[0]
                if check_password_hash(user["password_hash"], password):
                    return _attach_child_profile(user)
        except Exception as e:
            logger.warning("Supabase authenticate_user failed, falling back to local DB: %s", e)

    # Local DB fallback
    local_data = _load_local_db()
    user = next((u for u in local_data.get("users", []) if u["username"].lower() == username.lower()), None)
    if user and check_password_hash(user["password_hash"], password):
        return _attach_child_profile(user)
    return None


def create_user(
    username: str, 
    password_hash: str, 
    role: str = "user",
    child_nickname: str = "",
    child_gender: str = "",
    child_birth_year: str = ""
) -> dict:
    user_id = str(uuid.uuid4())
    user_record = {
        "id": user_id,
        "username": username,
        "password_hash": password_hash,
        "role": role,
        "child_nickname": child_nickname,
        "child_gender": child_gender,
        "child_birth_year": child_birth_year,
        "created_at": datetime.now().isoformat()
    }
    db = get_db()
    if db is not None:
        try:
            insert_data = {
                "username": username,
                "password_hash": password_hash,
                "role": role,
            }
            result = db.table("users").insert(insert_data).execute()
            if result.data:
                created = dict(result.data[0])
                created.setdefault("child_nickname", child_nickname)
                created.setdefault("child_gender", child_gender)
                created.setdefault("child_birth_year", child_birth_year)
                # Persist child profile metadata locally so subsequent logins restore it
                if child_nickname or child_gender or child_birth_year:
                    local_data = _load_local_db()
                    profiles = local_data.setdefault("user_profiles", {})
                    profile_entry = {
                        "child_nickname": child_nickname,
                        "child_gender": child_gender,
                        "child_birth_year": child_birth_year,
                    }
                    profiles[str(created["id"])] = profile_entry
                    profiles[username.lower()] = profile_entry
                    _save_local_db(local_data)
                return created
        except Exception as e:
            err_msg = str(e)
            if "duplicate key" in err_msg.lower() or "unique" in err_msg.lower():
                raise ValueError("Username already taken") from e
            logger.warning("Supabase create_user failed, saving locally: %s", e)

    # Local DB fallback
    local_data = _load_local_db()
    if any(u["username"].lower() == username.lower() for u in local_data.get("users", [])):
        raise ValueError("Username already taken")
    local_data.setdefault("users", []).append(user_record)
    _save_local_db(local_data)
    return user_record



def change_password(user_id: str, new_password_hash: str) -> bool:
    db = get_db()
    if db is not None and _is_valid_uuid(user_id):
        try:
            res = db.table("users").update({"password_hash": new_password_hash}).eq("id", user_id).execute()
            if res.data:
                return True
        except Exception as e:
            logger.warning("Supabase change_password failed, updating local DB: %s", e)

    local_data = _load_local_db()
    for u in local_data.get("users", []):
        if u["id"] == user_id:
            u["password_hash"] = new_password_hash
            _save_local_db(local_data)
            return True
    return False


_FRONTEND_TO_DB_CATEGORY = {
    "subject": "people",
    "verb": "verbs",
    "object": "food",
    "location": "places",
    "feeling": "feelings",
    "body_part": "body",
    "shortcut": "shortcuts",
    "action": "actions",
    "emergency": "shortcuts",
}

_DB_TO_FRONTEND_CATEGORY = {
    "people": "subject",
    "verbs": "verb",
    "actions": "verb",
    "choices": "verb",
    "food": "object",
    "drinks": "object",
    "places": "location",
    "feelings": "feeling",
    "body": "body_part",
    "shortcuts": "shortcut",
}


# ── Custom Card Studio ──
def save_custom_card(card_data: dict, user_id: str | None = None) -> dict:
    card_id = card_data.get("id") or f"custom_{uuid.uuid4().hex[:8]}"
    owner_id = user_id or card_data.get("user_id") or "default_owner"
    record = {
        "id": card_id,
        "user_id": owner_id,
        "category": card_data.get("category", "object"),
        "burmese": card_data.get("burmese", ""),
        "englishMeaning": card_data.get("englishMeaning", ""),
        "emoji": card_data.get("emoji", "⭐"),
        "image_url": card_data.get("image_url", ""),
        "audio_url": card_data.get("audio_url", ""),
        "card_type": card_data.get("card_type", "custom"), # 'ai_speech', 'custom_voice', 'story_1min'
        "created_at": datetime.now().isoformat()
    }
    local_data = _load_local_db()
    local_data.setdefault("custom_cards", []).append(record)
    _save_local_db(local_data)

    # Best-effort sync of non-audio cards to Supabase icons table
    db = get_db()
    if db is not None and record["card_type"] != "story_1min" and not record["audio_url"]:
        db_cat = _FRONTEND_TO_DB_CATEGORY.get(record["category"], record["category"])
        try:
            db.table("icons").insert({
                "id": record["id"],
                "category_id": db_cat,
                "label_en": record["englishMeaning"],
                "label_my": record["burmese"],
                "image_url": record["image_url"] or record["emoji"]
            }).execute()
        except Exception as e:
            logger.warning("Supabase save_custom_card sync skipped: %s", e)

    return record


# Built-in short Burmese bedtime stories (bundled as static MP3s in frontend/public/stories/)
DEFAULT_STORIES = [
    {
        "id": "story_rabbit_turtle",
        "user_id": None,
        "category": "shortcut",
        "burmese": "ရွှေယုန်နဲ့ လိပ်ကလေး",
        "englishMeaning": "The Golden Rabbit & Little Turtle (33s)",
        "emoji": "🐰",
        "image_url": "",
        "audio_url": "/stories/rabbit-and-turtle.mp3",
        "card_type": "story_1min",
    },
    {
        "id": "story_stars_moon",
        "user_id": None,
        "category": "shortcut",
        "burmese": "ကြယ်လေးတွေနဲ့ လမင်းကြီး",
        "englishMeaning": "Little Stars & The Moon (30s)",
        "emoji": "🌙",
        "image_url": "",
        "audio_url": "/stories/stars-and-moon.mp3",
        "card_type": "story_1min",
    },
    {
        "id": "story_little_duck",
        "user_id": None,
        "category": "shortcut",
        "burmese": "မိုးရွာထဲက ဘဲကလေး",
        "englishMeaning": "The Little Duck in the Rain (28s)",
        "emoji": "🐥",
        "image_url": "",
        "audio_url": "/stories/little-duck.mp3",
        "card_type": "story_1min",
    },
]


def get_custom_cards(user_id: str | None = None) -> list[dict]:
    local_data = _load_local_db()
    all_cards = list(local_data.get("custom_cards", []))
    if user_id:
        cards = [c for c in all_cards if c.get("user_id") == user_id or not c.get("user_id")]
    else:
        cards = all_cards

    # Ensure the built-in curated short stories are always present (including on Render)
    existing_ids = {c.get("id") for c in cards if c.get("id")}
    for story in DEFAULT_STORIES:
        if story["id"] not in existing_ids:
            cards.append(dict(story))
            existing_ids.add(story["id"])

    known_ids = {c.get("id") for c in all_cards if c.get("id")} | existing_ids
    db = get_db()
    if db is not None:
        try:
            res = db.table("icons").select("*").like("id", "custom_%").execute()
            for icon in (res.data or []):
                if icon.get("id") in known_ids:
                    continue
                img = (icon.get("image_url") or "").strip()
                is_url = img.startswith("http") or img.startswith("data:")
                cards.append({
                    "id": icon.get("id"),
                    "category": _DB_TO_FRONTEND_CATEGORY.get(icon.get("category_id", ""), icon.get("category_id", "object")),
                    "burmese": (icon.get("label_my") or "").strip(),
                    "englishMeaning": (icon.get("label_en") or "").strip(),
                    "emoji": "" if is_url else img,
                    "image_url": img if is_url else "",
                    "card_type": "ai_speech",
                })
        except Exception as e:
            logger.warning("Supabase get_custom_cards failed: %s", e)

    return cards


def delete_custom_card(card_id: str, user_id: str | None = None) -> bool:
    db = get_db()
    if db is not None:
        try:
            db.table("icons").delete().eq("id", card_id).execute()
        except Exception as e:
            logger.warning("Supabase delete_custom_card failed: %s", e)

    local_data = _load_local_db()
    local_data["custom_cards"] = [
        c for c in local_data.get("custom_cards", [])
        if not (c.get("id") == card_id and (user_id is None or c.get("user_id") == user_id or not c.get("user_id")))
    ]
    _save_local_db(local_data)
    return True


def update_custom_card(card_id: str, card_data: dict, user_id: str | None = None) -> dict | None:
    sb_updated = False
    db = get_db()
    if db is not None:
        try:
            cat = card_data.get("category", "")
            db_cat = _FRONTEND_TO_DB_CATEGORY.get(cat, cat)
            res = db.table("icons").update({
                "category_id": db_cat,
                "label_en": card_data.get("englishMeaning"),
                "label_my": card_data.get("burmese"),
                "image_url": card_data.get("image_url") or card_data.get("emoji")
            }).eq("id", card_id).execute()
            if res.data:
                sb_updated = True
        except Exception as e:
            logger.warning("Supabase update_custom_card failed: %s", e)

    local_data = _load_local_db()
    cards = local_data.setdefault("custom_cards", [])
    for c in cards:
        if c.get("id") == card_id and (user_id is None or c.get("user_id") == user_id or not c.get("user_id")):
            c.update({
                "category": card_data.get("category", c.get("category")),
                "burmese": card_data.get("burmese", c.get("burmese")),
                "englishMeaning": card_data.get("englishMeaning", c.get("englishMeaning")),
                "emoji": card_data.get("emoji", c.get("emoji")),
                "image_url": card_data.get("image_url", c.get("image_url")),
                "audio_url": card_data.get("audio_url", c.get("audio_url")),
                "card_type": card_data.get("card_type", c.get("card_type")),
            })
            _save_local_db(local_data)
            return c

    if sb_updated:
        synced_card = {
            "id": card_id,
            "user_id": user_id,
            "category": card_data.get("category", "object"),
            "burmese": card_data.get("burmese", ""),
            "englishMeaning": card_data.get("englishMeaning", ""),
            "emoji": card_data.get("emoji", "⭐"),
            "image_url": card_data.get("image_url", ""),
            "audio_url": card_data.get("audio_url", ""),
            "card_type": card_data.get("card_type", "ai_speech"),
        }
        cards.append(synced_card)
        _save_local_db(local_data)
        return synced_card

    return None



# ── Icons & Categories ──
LOCAL_SEED_CATEGORIES = [
    {"id": "food",     "name_en": "Food & Drink",  "name_my": "အစားအသောက်",   "color": "#FF6B6B", "icon_order": 1},
    {"id": "feelings", "name_en": "Feelings",      "name_my": "ခံစားချက်များ",    "color": "#FFD93D", "icon_order": 2},
    {"id": "actions",  "name_en": "Actions",       "name_my": "လုပ်ဆောင်ချက်များ", "color": "#6BCB77", "icon_order": 3},
    {"id": "verbs",    "name_en": "Verbs",         "name_my": "ကြိယာများ",       "color": "#4CAF50", "icon_order": 3},
    {"id": "places",   "name_en": "Places",        "name_my": "နေရာများ",        "color": "#4D96FF", "icon_order": 4},
    {"id": "people",   "name_en": "People",        "name_my": "လူများ",          "color": "#9B59B6", "icon_order": 5},
    {"id": "body",     "name_en": "Body & Health", "name_my": "ခန္ဓာကိုယ်",      "color": "#E67E22", "icon_order": 6},
    {"id": "shortcuts","name_en": "Shortcuts",     "name_my": "အတိုကောက်များ",  "color": "#F59E0B", "icon_order": 7},
    {"id": "choices",  "name_en": "Choices",       "name_my": "ရွေးချယ်မှုများ",  "color": "#EC4899", "icon_order": 8},
]

LOCAL_SEED_ICONS = [
    # Food & Drink
    {"id": "water",      "category_id": "food", "label_en": "Water",  "label_my": "ရေ",        "image_url": "💧",  "icon_order": 1},
    {"id": "noodles",    "category_id": "food", "label_en": "Noodles","label_my": "ခေါက်ဆွဲ",    "image_url": "🍜",  "icon_order": 2},
    {"id": "milk",       "category_id": "food", "label_en": "Milk",   "label_my": "နို့",        "image_url": "🥛",  "icon_order": 3},
    {"id": "banana",     "category_id": "food", "label_en": "Banana", "label_my": "ငှက်ပျောသီး","image_url": "🍌",  "icon_order": 4},
    {"id": "bread",      "category_id": "food", "label_en": "Bread",  "label_my": "ပေါင်မုန့်",   "image_url": "🍞",  "icon_order": 5},
    {"id": "chips",      "category_id": "food", "label_en": "Chips",  "label_my": "အာလူးကြော်",  "image_url": "🍟",  "icon_order": 6},
    {"id": "friedChicken","category_id": "food","label_en": "Fried chicken","label_my": "ကြက်ကြော်","image_url": "🍗","icon_order": 7},
    {"id": "cake",       "category_id": "food", "label_en": "Cake",   "label_my": "ကိတ်မုန့်",    "image_url": "🎂",  "icon_order": 8},
    {"id": "candy",      "category_id": "food", "label_en": "Candy",  "label_my": "သကြားလုံး",   "image_url": "🍬",  "icon_order": 9},
    {"id": "icecream",   "category_id": "food", "label_en": "Ice cream","label_my": "ရေခဲမုန့်",  "image_url": "🍦",  "icon_order": 10},
    {"id": "chocolate",  "category_id": "food", "label_en": "Chocolate","label_my": "ချောကလတ်",  "image_url": "🍫", "icon_order": 11},
    # Feelings
    {"id": "happy",      "category_id": "feelings", "label_en": "Happy",   "label_my": "ပျော်တယ်",     "image_url": "😊", "icon_order": 1},
    {"id": "sad",        "category_id": "feelings", "label_en": "Sad",     "label_my": "ဝမ်းနည်းတယ်",  "image_url": "😢", "icon_order": 2},
    {"id": "angry",      "category_id": "feelings", "label_en": "Angry",   "label_my": "စိတ်ဆိုးတယ်",   "image_url": "😠", "icon_order": 3},
    {"id": "scared",     "category_id": "feelings", "label_en": "Scared",  "label_my": "ကြောက်တယ်",    "image_url": "😨", "icon_order": 4},
    {"id": "tired",      "category_id": "feelings", "label_en": "Tired",   "label_my": "ပင်ပန်းတယ်",   "image_url": "😴", "icon_order": 5},
    {"id": "hungry",     "category_id": "feelings", "label_en": "Hungry",  "label_my": "ဗိုက်ဆာတယ်",   "image_url": "🤤", "icon_order": 6},
    {"id": "sick",       "category_id": "feelings", "label_en": "Sick",    "label_my": "မကျန်းမာဘူး",  "image_url": "🤒", "icon_order": 7},
    {"id": "love",       "category_id": "feelings", "label_en": "Love",    "label_my": "ချစ်တယ်",      "image_url": "❤️", "icon_order": 8},
    {"id": "cold",       "category_id": "feelings", "label_en": "Cold",    "label_my": "အေးတယ်",       "image_url": "🥶", "icon_order": 9},
    # Actions (activity-type — finish sentence directly)
    {"id": "run",        "category_id": "actions", "label_en": "Run",         "label_my": "ပြေးမယ်",       "image_url": "🏃", "icon_order": 1},
    {"id": "read",       "category_id": "actions", "label_en": "Read",        "label_my": "စာဖတ်မယ်",      "image_url": "📖", "icon_order": 2},
    {"id": "play",       "category_id": "actions", "label_en": "Play",        "label_my": "ကစားမယ်",       "image_url": "🎮", "icon_order": 3},
    {"id": "sleep",      "category_id": "actions", "label_en": "Sleep",       "label_my": "အိပ်မယ်",       "image_url": "🛏️", "icon_order": 4},
    {"id": "bath",       "category_id": "actions", "label_en": "Take a bath", "label_my": "ရေချိုးမယ်",     "image_url": "🚿", "icon_order": 5},
    {"id": "badminton",  "category_id": "actions", "label_en": "Play badminton","label_my": "ကြက်တောင်ရိုက်မယ်","image_url": "🏸","icon_order": 6},
    {"id": "swim",       "category_id": "actions", "label_en": "Swim",        "label_my": "ရေကူးမယ်",      "image_url": "🏊", "icon_order": 7},
    {"id": "football",   "category_id": "actions", "label_en": "Play football","label_my": "ဘောလုံးကန်မယ်",  "image_url": "⚽", "icon_order": 8},
    {"id": "bicycle",    "category_id": "actions", "label_en": "Ride bicycle","label_my": "စက်ဘီးစီးမယ်",   "image_url": "🚲", "icon_order": 9},
    # Verbs (eat/drink/go — route to page 3)
    {"id": "eat",        "category_id": "verbs", "label_en": "Eat",   "label_my": "စားမယ်",  "image_url": "🍽️", "icon_order": 1},
    {"id": "go",         "category_id": "verbs", "label_en": "Go",    "label_my": "သွားမယ်",  "image_url": "🚶",  "icon_order": 2},
    {"id": "drink",      "category_id": "verbs", "label_en": "Drink", "label_my": "သောက်မယ်","image_url": "🥤",  "icon_order": 3},
    # Places
    {"id": "home",       "category_id": "places", "label_en": "Home",     "label_my": "အိမ်",      "image_url": "🏠", "icon_order": 1},
    {"id": "school",     "category_id": "places", "label_en": "School",   "label_my": "ကျောင်း",   "image_url": "🏫", "icon_order": 2},
    {"id": "hospital",   "category_id": "places", "label_en": "Hospital", "label_my": "ဆေးရုံ",    "image_url": "🏥", "icon_order": 3},
    {"id": "park",       "category_id": "places", "label_en": "Park",     "label_my": "ပန်းခြံ",    "image_url": "🌳", "icon_order": 4},
    {"id": "market",     "category_id": "places", "label_en": "Market",   "label_my": "ဈေး",       "image_url": "🏪", "icon_order": 5},
    {"id": "playground", "category_id": "places", "label_en": "Playground","label_my": "ကစားကွင်း","image_url": "🛝", "icon_order": 6},
    {"id": "cinema",     "category_id": "places", "label_en": "Cinema",   "label_my": "ရုပ်ရှင်ရုံ","image_url": "🎬",  "icon_order": 7},
    {"id": "zoo",        "category_id": "places", "label_en": "Zoo",      "label_my": "တိရစ္ဆာန်ရုံ","image_url": "🐘","icon_order": 8},
    {"id": "pagoda",     "category_id": "places", "label_en": "Pagoda",   "label_my": "ဘုရား",     "image_url": "🛕", "icon_order": 9},
    # People
    {"id": "mom",        "category_id": "people", "label_en": "Mom",     "label_my": "အမေ",     "image_url": "👩", "icon_order": 1},
    {"id": "dad",        "category_id": "people", "label_en": "Dad",     "label_my": "အဖေ",     "image_url": "👨", "icon_order": 2},
    {"id": "teacher",    "category_id": "people", "label_en": "Teacher", "label_my": "တီချယ်",   "image_url": "👩‍🏫","icon_order": 3},
    {"id": "friend",     "category_id": "people", "label_en": "Friend",  "label_my": "သူငယ်ချင်း","image_url": "👫", "icon_order": 4},
    {"id": "grandpa",    "category_id": "people", "label_en": "Grandpa", "label_my": "အဖိုး",     "image_url": "👴", "icon_order": 5},
    {"id": "grandma",    "category_id": "people", "label_en": "Grandma", "label_my": "အဖွား",     "image_url": "👵", "icon_order": 6},
    {"id": "uncle",      "category_id": "people", "label_en": "Uncle",   "label_my": "ဦးလေး",    "image_url": "👨‍💼","icon_order": 7},
    {"id": "aunt",       "category_id": "people", "label_en": "Aunt",    "label_my": "အန်တီ",    "image_url": "👩‍💼","icon_order": 8},
    {"id": "he",         "category_id": "people", "label_en": "He",      "label_my": "သူ",       "image_url": "👦", "icon_order": 9},
    {"id": "she",        "category_id": "people", "label_en": "She",     "label_my": "သူမ",      "image_url": "👧", "icon_order": 10},
    # Body & Health
    {"id": "head",       "category_id": "body", "label_en": "Head hurts",    "label_my": "ခေါင်းကိုက်တယ်","image_url": "🤕","icon_order": 1},
    {"id": "stomach",    "category_id": "body", "label_en": "Stomach hurts", "label_my": "ဗိုက်နာတယ်",    "image_url": "🤢","icon_order": 2},
    {"id": "hot",        "category_id": "body", "label_en": "Hot",           "label_my": "ပူတယ်",        "image_url": "🥵","icon_order": 3},
    # Shortcuts
    {"id": "yes",         "category_id": "shortcuts", "label_en": "Yes",                "label_my": "ဟုတ်ကဲ့",      "image_url": "👍", "icon_order": 1},
    {"id": "no",          "category_id": "shortcuts", "label_en": "No",                 "label_my": "မဟုတ်ဘူး",     "image_url": "👎", "icon_order": 2},
    {"id": "emergency",   "category_id": "shortcuts", "label_en": "Help, emergency",    "label_my": "အရေးပေါ်ကူညီပါ","image_url": "🆘","icon_order": 3},
    {"id": "toilet",      "category_id": "shortcuts", "label_en": "Toilet",             "label_my": "အိမ်သာသွားမယ်","image_url": "🚽","icon_order": 4},
    {"id": "drinkWater",  "category_id": "shortcuts", "label_en": "I want to drink water","label_my": "ရေသောက်မယ်","image_url": "🚰","icon_order": 5},
    {"id": "iAmHungry",   "category_id": "shortcuts", "label_en": "I am hungry",        "label_my": "ဗိုက်ဆာတယ်",   "image_url": "🍽️","icon_order": 6},
    {"id": "wantToSleep", "category_id": "shortcuts", "label_en": "Want to sleep",      "label_my": "အိပ်ချင်တယ်",  "image_url": "🥱", "icon_order": 7},
    {"id": "iAmScare",    "category_id": "shortcuts", "label_en": "I am scared",        "label_my": "ကြောက်တယ်",   "image_url": "😨", "icon_order": 8},
    # Choices (modals)
    {"id": "wantTo",      "category_id": "choices", "label_en": "Want to",      "label_my": "လုပ်ချင်တယ်", "image_url": "🤲", "icon_order": 1},
    {"id": "dontWantTo",  "category_id": "choices", "label_en": "Don't want to","label_my": "မလုပ်ချင်ဘူး","image_url": "🙅", "icon_order": 2},
]


def _clean_icon(icon: dict) -> dict:
    cleaned = dict(icon)
    for field in ("image_url", "label_my", "label_en"):
        if isinstance(cleaned.get(field), str):
            cleaned[field] = cleaned[field].strip()
    return cleaned


def get_categories() -> list[dict]:
    db = get_db()
    if db is not None:
        try:
            result = db.table("categories").select("*").order("icon_order").execute()
            if result.data:
                return result.data
        except Exception as e:
            logger.error("get_categories failed, using local seed: %s", e)
    return list(LOCAL_SEED_CATEGORIES)


def get_icons(category_id: str | None = None) -> list[dict]:
    db = get_db()
    if db is not None:
        try:
            query = db.table("icons").select("*").order("icon_order")
            if category_id:
                query = query.eq("category_id", category_id)
            result = query.execute()
            if result.data:
                return [_clean_icon(ic) for ic in result.data]
        except Exception as e:
            logger.error("get_icons failed, using local seed: %s", e)
    icons = list(LOCAL_SEED_ICONS)
    if category_id:
        icons = [ic for ic in icons if ic["category_id"] == category_id]
    return icons


# ── Favorites ──
def get_favorites(user_id: str) -> list[dict]:
    db = get_db()
    if db is not None and _is_valid_uuid(user_id):
        try:
            result = db.table("favorites").select("*, icons(*)").eq("user_id", user_id).execute()
            return [_clean_icon(r["icons"]) for r in result.data if r.get("icons")]
        except Exception as e:
            logger.error("get_favorites failed: %s", e)
    return []


def toggle_favorite(user_id: str, icon_id: str) -> bool:
    db = get_db()
    if db is not None and _is_valid_uuid(user_id):
        try:
            existing = (db.table("favorites")
                        .select("*")
                        .eq("user_id", user_id)
                        .eq("icon_id", icon_id)
                        .execute())
            if existing.data:
                (db.table("favorites")
                 .delete()
                 .eq("user_id", user_id)
                 .eq("icon_id", icon_id)
                 .execute())
                return False
            else:
                db.table("favorites").insert({
                    "user_id": user_id,
                    "icon_id": icon_id
                }).execute()
                return True
        except Exception as e:
            logger.error("toggle_favorite failed: %s", e)
    return False


# ── Sentences ──
def save_sentence(user_id: str, text_my: str, text_en: str = "") -> dict:
    record = {
        "id": str(uuid.uuid4()),
        "user_id": user_id,
        "text_my": text_my,
        "text_en": text_en,
        "created_at": datetime.now().isoformat()
    }
    db = get_db()
    if db is not None and _is_valid_uuid(user_id):
        try:
            result = db.table("sentences").insert({
                "user_id": user_id,
                "text_my": text_my,
                "text_en": text_en
            }).execute()
            if result.data:
                return result.data[0]
        except Exception as e:
            logger.warning("Supabase save_sentence failed, saving to local DB: %s", e)

    local_data = _load_local_db()
    local_data.setdefault("sentences", []).append(record)
    _save_local_db(local_data)
    return record


def get_recent_sentences(user_id: str, limit: int = 10) -> list[dict]:
    db = get_db()
    if db is not None and _is_valid_uuid(user_id):
        try:
            result = (db.table("sentences")
                       .select("*")
                       .eq("user_id", user_id)
                       .order("created_at", desc=True)
                       .limit(limit)
                       .execute())
            if result.data:
                return result.data
        except Exception as e:
            logger.error("get_recent_sentences failed: %s", e)

    local_data = _load_local_db()
    local_sents = [s for s in local_data.get("sentences", []) if s.get("user_id") == user_id]
    local_sents.sort(key=lambda s: s.get("created_at", ""), reverse=True)
    return local_sents[:limit]

def get_sentence_analytics(user_id: str | None = None) -> dict:
    local_data = _load_local_db()
    local_sentences = local_data.get("sentences", [])
    if user_id:
        local_sentences = [
            s for s in local_sentences
            if s.get("user_id") in (user_id, "guest_child", None, "")
        ]

    db_sentences = []
    db = get_db()
    if db is not None:
        try:
            query = db.table("sentences").select("*")
            if user_id and _is_valid_uuid(user_id):
                query = query.eq("user_id", user_id)
            elif user_id:
                query = None
            if query is not None:
                result = query.execute()
                if result.data:
                    db_sentences = result.data
        except Exception as e:
            logger.warning("Supabase get_sentence_analytics failed, using local DB: %s", e)

    seen_ids = set()
    sentences = []
    for s in db_sentences + local_sentences:
        sid = s.get("id")
        if sid and sid in seen_ids:
            continue
        if sid:
            seen_ids.add(sid)
        sentences.append(s)

    now = datetime.now()
    from collections import defaultdict, Counter

    FOOD_ACTION_KEYWORDS = ["စား", "သောက်", "လုပ်", "သွား", "ကစား", "ဖတ်", "ကြည့်", "အိပ်", "ရေ", "မုန့်", "ကစားစရာ", "သီး", "စာအုပ်", "ဖုန်း", "ထမင်း", "နို့", "ရေချိုး", "လက်ဆေး", "ပြေး"]

    daily_counts = defaultdict(int)
    weekly_counts = defaultdict(int)
    monthly_counts = defaultdict(int)
    category_counts = defaultdict(int)

    word_counter = Counter()
    food_action_word_counter = Counter()
    sentence_counter = Counter()

    daily_logs = defaultdict(list)
    weekly_logs = defaultdict(list)

    for s in sentences:
        dt_str = s.get("created_at") or ""
        try:
            dt = datetime.fromisoformat(dt_str.replace("Z", "+00:00"))
        except Exception:
            dt = now

        day_key = dt.strftime("%Y-%m-%d")
        week_key = f"Week {dt.isocalendar()[1]} ({dt.strftime('%b %Y')})"
        month_key = dt.strftime("%b %Y")
        time_str = dt.strftime("%I:%M %p")

        daily_counts[day_key] += 1
        weekly_counts[week_key] += 1
        monthly_counts[month_key] += 1

        text_my = s.get("text_my", "").strip()
        text_en = s.get("text_en", "").strip()

        if text_my:
            sentence_counter[text_my] += 1
            words = text_my.split()
            for w in words:
                if len(w) > 0:
                    word_counter[w] += 1
                    if any(kw in w for kw in FOOD_ACTION_KEYWORDS):
                        food_action_word_counter[w] += 1

        sentence_item = {
            "text_my": text_my,
            "text_en": text_en,
            "time": time_str
        }
        daily_logs[day_key].append(sentence_item)
        weekly_logs[week_key].append(sentence_item)

        # Categorize words spoken
        if any(v in text_my for v in ["လိုချင်", "စား", "သောက်", "လုပ်", "သွား", "ကစား", "ဖတ်", "ကြည့်", "အိပ်"]):
            category_counts["Actions & Verbs"] += 1
        if any(p in text_my for p in ["သား", "သမီး", "မေမေ", "ဖေဖေ", "တီချယ်", "သူငယ်ချင်း", "သူ"]):
            category_counts["People & Subjects"] += 1
        if any(o in text_my for o in ["ရေ", "မုန့်", "ကစားစရာ", "သီး", "စာအုပ်", "ဖုန်း"]):
            category_counts["Objects & Foods"] += 1
        if any(f in text_my for f in ["ပျော်", "နာ", "ဝမ်းနည်း", "ခံစား", "ကြောက်", "ပင်ပန်း"]):
            category_counts["Feelings & Health"] += 1

    # Format top words
    top_words = [{"word": word, "count": count} for word, count in word_counter.most_common(12)]

    # Format top sentences
    top_sentences = [{"sentence": sent, "count": count} for sent, count in sentence_counter.most_common(10)]

    # Format daily report
    daily_report = []
    for d_key in sorted(daily_logs.keys(), reverse=True):
        daily_report.append({
            "date": d_key,
            "count": len(daily_logs[d_key]),
            "sentences": daily_logs[d_key]
        })

    # Format weekly report
    weekly_report = []
    for w_key in sorted(weekly_logs.keys(), reverse=True):
        weekly_report.append({
            "week": w_key,
            "count": len(weekly_logs[w_key]),
            "sentences": weekly_logs[w_key]
        })

    top_food_action = food_action_word_counter.most_common(1)
    top_food_action_word = {"word": top_food_action[0][0], "count": top_food_action[0][1]} if top_food_action else {"word": "မရှိသေးပါ", "count": 0}

    return {
        "total_sentences": len(sentences),
        "daily": dict(daily_counts),
        "weekly": dict(weekly_counts),
        "monthly": dict(monthly_counts),
        "categories": dict(category_counts),
        "top_words": top_words,
        "top_sentences": top_sentences,
        "daily_report": daily_report,
        "weekly_report": weekly_report,
        "top_food_action_word": top_food_action_word
    }




# ── Routines ──
def create_routine(caregiver_id: str, name: str, steps: list[dict]) -> dict:
    routine_id = str(uuid.uuid4())
    routine = {
        "id": routine_id,
        "caregiver_id": caregiver_id,
        "name": name,
        "steps": steps,
        "created_at": datetime.now().isoformat()
    }
    db = get_db()
    if db is not None and _is_valid_uuid(caregiver_id):
        try:
            result = db.table("routines").insert({
                "caregiver_id": caregiver_id,
                "name": name
            }).execute()
            if result.data:
                step_records = [
                    {"routine_id": result.data[0]["id"], "icon_id": s["icon_id"], "label": s["label"], "step_order": s["order"]}
                    for s in steps
                ]
                if step_records:
                    db.table("routine_steps").insert(step_records).execute()
                return result.data[0]
        except Exception as e:
            logger.warning("Supabase create_routine failed, saving locally: %s", e)

    local_data = _load_local_db()
    local_data.setdefault("routines", []).append(routine)
    _save_local_db(local_data)
    return routine


def get_routines(caregiver_id: str | None = None) -> list[dict]:
    db = get_db()
    if db is not None and (caregiver_id is None or _is_valid_uuid(caregiver_id)):
        try:
            query = db.table("routines").select("*")
            if caregiver_id:
                query = query.eq("caregiver_id", caregiver_id)
            result = query.order("created_at", desc=True).execute()
            if result.data:
                return result.data
        except Exception as e:
            logger.error("get_routines failed, using local DB: %s", e)

    local_data = _load_local_db()
    if caregiver_id:
        return [r for r in local_data.get("routines", []) if r.get("caregiver_id") == caregiver_id]
    return local_data.get("routines", [])


def get_routine_steps(routine_id: str) -> list[dict]:
    db = get_db()
    if db is not None and _is_valid_uuid(routine_id):
        try:
            result = (db.table("routine_steps")
                       .select("*")
                       .eq("routine_id", routine_id)
                       .order("step_order")
                       .execute())
            if result.data:
                return result.data
        except Exception as e:
            logger.error("get_routine_steps failed, using local DB: %s", e)

    local_data = _load_local_db()
    routine = next((r for r in local_data.get("routines", []) if r.get("id") == routine_id), None)
    if routine:
        return routine.get("steps", [])
    return []


def delete_routine(routine_id: str) -> None:
    db = get_db()
    if db is not None and _is_valid_uuid(routine_id):
        try:
            db.table("routines").delete().eq("id", routine_id).execute()
        except Exception as e:
            logger.error("delete_routine failed: %s", e)

    local_data = _load_local_db()
    local_data["routines"] = [r for r in local_data.get("routines", []) if r.get("id") != routine_id]
    _save_local_db(local_data)


# ── Emotions (AuraAACSensor) ──
def log_emotion(emotion: str, user_id: str = "guest_child") -> dict:
    entry = {
        "id": str(uuid.uuid4()),
        "user_id": user_id,
        "emotion": emotion,
        "timestamp": datetime.now().isoformat(),
    }
    local_data = _load_local_db()
    emotions = local_data.setdefault("emotions", [])
    emotions.append(entry)
    # Keep bounded to the most recent 500 readings
    if len(emotions) > 500:
        local_data["emotions"] = emotions[-500:]
    _save_local_db(local_data)
    return entry


def get_emotion_history(user_id: str | None = None, limit: int = 100) -> list[dict]:
    local_data = _load_local_db()
    emotions = list(local_data.get("emotions", []))
    if user_id:
        emotions = [e for e in emotions if e.get("user_id") in (user_id, "guest_child", None, "")]
    emotions.sort(key=lambda e: e.get("timestamp", ""), reverse=True)
    return emotions[:limit]


def get_emotion_stats(user_id: str | None = None) -> dict:
    from collections import defaultdict
    entries = get_emotion_history(user_id=user_id, limit=500)
    counts: dict[str, int] = defaultdict(int)
    daily: dict[str, int] = defaultdict(int)
    hourly: dict[str, int] = defaultdict(int)

    for e in entries:
        emo = (e.get("emotion") or "neutral").lower()
        counts[emo] += 1
        ts = e.get("timestamp") or ""
        try:
            dt = datetime.fromisoformat(ts.replace("Z", "+00:00"))
            daily[dt.strftime("%Y-%m-%d")] += 1
            hourly[dt.strftime("%H:00")] += 1
        except Exception:
            pass

    return {
        "total": len(entries),
        "counts": dict(counts),
        "daily": dict(sorted(daily.items())),
        "hourly": dict(sorted(hourly.items())),
    }

