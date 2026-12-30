"""AI review prompt building, caching and provider integration."""
from __future__ import annotations

import hashlib
import logging
import os
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from django.conf import settings
from django.core.cache import cache

from apps.core.smart_text import pick

logger = logging.getLogger(__name__)

CACHE_TTL_SECONDS = 60 * 60 * 24 * 30  # 30 days
CACHE_PREFIX = "competitions:ai_review:"

PROMPT_PATH = Path(__file__).resolve().parent / "ai_prompts" / "canonical_review.txt"

_FALLBACK_PROMPT = (
    "You are an empathetic school coach. Produce a concise, age-appropriate, "
    "encouraging Performance Review with sections: Compliment, Performance Summary, "
    "Encouragement, Practical Tips. 120-220 words, supportive tone."
)


def load_canonical_prompt() -> str:
    try:
        return PROMPT_PATH.read_text(encoding="utf-8")
    except FileNotFoundError:
        logger.warning("Canonical prompt file missing at %s", PROMPT_PATH)
        return _FALLBACK_PROMPT


@dataclass
class ReviewItem:
    student_id: int | None
    student_name: str
    student_age: int | None
    student_class: str
    competition_id: int | None
    competition_name: str
    competition_type: str
    competition_level: str
    position: str
    points: int
    personal_contribution: str
    performance_notes: str

    @classmethod
    def from_validated(cls, data: dict[str, Any]) -> "ReviewItem":
        return cls(
            student_id=data.get("student_id"),
            student_name=data.get("student_name", ""),
            student_age=data.get("student_age"),
            student_class=data.get("student_class", ""),
            competition_id=data.get("competition_id"),
            competition_name=data.get("competition_name", ""),
            competition_type=data.get("competition_type", ""),
            competition_level=data.get("competition_level", ""),
            position=data["position"],
            points=int(data.get("points") or 0),
            personal_contribution=data.get("personal_contribution", ""),
            performance_notes=data.get("performance_notes", ""),
        )


def hash_payload(item: ReviewItem) -> str:
    canonical = "|".join([
        str(item.student_id or ""),
        str(item.competition_id or ""),
        item.position or "",
        (item.personal_contribution or "").strip().lower(),
    ])
    return hashlib.sha256(canonical.encode("utf-8")).hexdigest()


def build_prompt(item: ReviewItem) -> str:
    base = load_canonical_prompt()
    allow_pii = bool(getattr(settings, "ALLOW_EXTERNAL_AI", False))
    name_block = item.student_name if allow_pii else "the student"
    structured = "\n".join([
        "",
        "Structured input:",
        f"- Student: {name_block}",
        f"- Age: {item.student_age or 'unspecified'}",
        f"- Class: {item.student_class or 'unspecified'}",
        f"- Competition: {item.competition_name or 'unspecified'}",
        f"- Type: {item.competition_type or 'unspecified'}",
        f"- Level: {item.competition_level or 'unspecified'}",
        f"- Position: {item.position}",
        f"- Points: {item.points}",
        f"- Personal contribution: {item.personal_contribution or 'none'}",
        f"- Teacher notes: {item.performance_notes or 'none'}",
    ])
    return f"{base.rstrip()}\n{structured}\n"


PLACES = {
    "1st": "first place", "2nd": "second place", "3rd": "third place", "consolation": "a consolation prize",
}
COMPLIMENTS = {
    "won": ["A wonderful achievement, {name}!", "Congratulations, {name}! This is well earned.", "What a performance, {name}!", "The whole school is proud of you, {name}."],
    "took_part": ["Well done for stepping forward, {name}.", "{name} showed real spirit.", "It takes courage to take part, and {name} has it.", "Thank you for giving your best, {name}."],
    "not_there": ["We value {name} in our school family.", "{name} has a lot to offer.", "There is much we look forward to seeing from {name}."],
}
# What a type of event asks of a child, and what to practise for the next one.
STRENGTHS = {
    "academic": ["clear thinking", "careful preparation", "a quick mind under time pressure"],
    "sports": ["stamina and team spirit", "discipline in training", "fair play"],
    "cultural": ["confidence on the stage", "expression and rhythm", "respect for our traditions"],
    "arts": ["imagination", "patience and an eye for detail", "a style of their own"],
    "debate": ["clear speaking", "listening and answering calmly", "well-chosen arguments"],
    "stem": ["curiosity", "working step by step through a problem", "a practical, inventive mind"],
    "other": ["enthusiasm", "steady effort", "a positive attitude"],
}
TIPS = {
    "academic": ["Solve one timed paper a week.", "Keep a small book of mistakes and corrections.", "Explain a topic to a friend; it shows what is still unclear.", "Read a little beyond the textbook."],
    "sports": ["Warm up and stretch every day.", "Practise one skill at a time until it is natural.", "Sleep and eat well before a match.", "Watch good players and note what they do."],
    "cultural": ["Rehearse in front of the family.", "Record a rehearsal and watch it once.", "Learn the meaning behind the piece.", "Practise in the costume once before the day."],
    "arts": ["Keep a sketchbook and draw a little daily.", "Try one new material each month.", "Look at the work of other artists.", "Plan the page before starting."],
    "debate": ["Read a newspaper article a day and sum it up in three sentences.", "Prepare the other side's arguments too.", "Practise speaking slowly.", "Time your speech at home."],
    "stem": ["Build something small every month.", "Write down what you tried and what happened.", "Ask why at least once in every class.", "Work with a partner and share the tasks."],
    "other": ["Practise a little and often.", "Ask a teacher what to work on next.", "Set one small goal for the next event.", "Try a new role next time."],
}
SPURS = {
    "won": ["Keep this momentum and help others find theirs.", "The next level is within reach.", "Stay humble, stay hungry to learn."],
    "took_part": ["Every event makes the next one easier.", "Progress like this turns into prizes.", "Keep showing up; it always pays."],
    "not_there": ["The next event is a fresh chance.", "A small part is a good way to begin.", "We would love to see {name} take part soon."],
}
LEVELS = {"district": "district", "state": "state", "national": "national", "international": "international", "inter_school": "inter-school"}


def write_review(item: ReviewItem, turn: int = 0) -> str:
    """A review from what is known about this child and this event, without any outside service."""
    name = (item.student_name or "").strip().split(" ")[0] or "the student"
    event = item.competition_name or "this event"
    kind = (item.competition_type or "").strip().lower()
    kind = kind if kind in STRENGTHS else "other"
    level = LEVELS.get((item.competition_level or "").strip().lower().replace("-", "_").replace(" ", "_"))
    result = "won" if item.position in PLACES else "not_there" if item.position == "not_participated" else "took_part"
    seed = (item.student_id or item.student_name, item.competition_id or event, item.position)
    words = {"name": name}
    choose = lambda choices, what, step=0: pick(choices, *seed, what, turn=turn + step).format(**words)  # noqa: E731

    at = f"{event}, {'an' if level[0] in 'aeiou' else 'a'} {level} event" if level else event
    if result == "won":
        summary = f"{name} won {PLACES[item.position]} in {at}, showing {choose(STRENGTHS[kind], 'strength')}."
    elif result == "took_part":
        summary = f"{name} took part in {at} and showed {choose(STRENGTHS[kind], 'strength')}."
    else:
        summary = f"{name} did not take part in {event} this time."
    known = [text.strip().rstrip(".") for text in (item.personal_contribution, item.performance_notes) if (text or "").strip()]
    if known:
        summary += " " + ". ".join(text[:1].upper() + text[1:] for text in known) + "."
    return (
        "Performance Review\n\n"
        f"Compliment: {choose(COMPLIMENTS[result], 'compliment')}\n\n"
        f"Performance Summary: {summary}\n\n"
        f"Encouragement: {choose(SPURS[result], 'spur')}\n\n"
        f"Practical Tips: {choose(TIPS[kind], 'tip')} {choose(TIPS[kind], 'tip', 1)}"
    )


def provider_ready() -> bool:
    """Whether the school's platform has an outside writing service set up. It works fully without one."""
    provider = getattr(settings, "AI_PROVIDER", os.getenv("AI_PROVIDER", "stub")).lower()
    return provider != "stub" and bool(getattr(settings, "AI_API_KEY", os.getenv("AI_API_KEY", "")))


def call_provider(prompt: str) -> tuple[str, float]:
    """Call the configured AI provider. Returns (text, cost_estimate). Raises on failure."""
    provider = getattr(settings, "AI_PROVIDER", os.getenv("AI_PROVIDER", "stub")).lower()
    api_key = getattr(settings, "AI_API_KEY", os.getenv("AI_API_KEY", ""))

    if provider == "stub" or not api_key:
        raise RuntimeError("AI provider not configured")

    if provider == "openai":
        from openai import OpenAI  # type: ignore

        client = OpenAI(api_key=api_key)
        model = getattr(settings, "AI_MODEL", os.getenv("AI_MODEL", "gpt-4o-mini"))
        resp = client.chat.completions.create(
            model=model,
            messages=[{"role": "user", "content": prompt}],
            temperature=0.7,
            max_tokens=500,
        )
        text = resp.choices[0].message.content or ""
        usage = getattr(resp, "usage", None)
        tokens = (usage.total_tokens if usage else 0) or 0
        cost = round(tokens * 0.000002, 6)
        return text.strip(), float(cost)

    raise RuntimeError(f"Unsupported AI provider: {provider}")


def get_or_generate_review(item: ReviewItem, user=None, turn: int = 0) -> dict[str, Any]:
    """Return review dict with cache + log handling. Without an outside service it is written here."""
    from .models import AIRequestLog

    prompt_hash = hash_payload(item)
    if not provider_ready():
        return {"review": write_review(item, turn), "prompt_hash": prompt_hash, "cache_hit": False, "fallback": False}

    cache_key = f"{CACHE_PREFIX}{prompt_hash}"
    cached = cache.get(cache_key)
    if cached:
        return {"review": cached, "prompt_hash": prompt_hash, "cache_hit": True, "fallback": False}

    prompt = build_prompt(item)
    fallback = False
    cost = 0.0
    error = ""
    try:
        review_text, cost = call_provider(prompt)
    except Exception as exc:
        logger.warning("AI provider failed, using fallback: %s", exc)
        review_text = write_review(item, turn)
        fallback = True
        error = str(exc)[:500]

    if not fallback:  # the plain text must not stand in for a real review for a month
        cache.set(cache_key, review_text, CACHE_TTL_SECONDS)

    AIRequestLog.objects.create(
        user=user if user and getattr(user, "is_authenticated", False) else None,
        prompt_hash=prompt_hash,
        prompt=prompt,
        response=review_text,
        cost_estimate=cost,
        cache_hit=False,
        error=error,
    )

    return {"review": review_text, "prompt_hash": prompt_hash, "cache_hit": False, "fallback": fallback}
