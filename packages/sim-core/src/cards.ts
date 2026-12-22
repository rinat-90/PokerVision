import { RANKS, SUITS, type Card, type Rank, type Suit } from "@poker-vision/poker-engine";

const SUIT_CODES: Record<string, Suit> = { c: "clubs", d: "diamonds", h: "hearts", s: "spades" };

/** Parses "As", "Td", "10h". */
export function parseCard(text: string): Card {
  const m = /^(10|[2-9TJQKA])([cdhs])$/i.exec(text.trim());
  if (!m) throw new Error(`Not a card: "${text}"`);
  const rankText = (m[1] as string).toUpperCase();
  const rank = (rankText === "10" ? "T" : rankText) as Rank;
  const suit = SUIT_CODES[(m[2] as string).toLowerCase()] as Suit;
  return { rank, suit };
}

/** Parses "AsKd", "As Kd", "Ah7c2d Ts 3h". */
export function parseCards(text: string): Card[] {
  const tokens = text.replace(/\s+/g, "").match(/(10|[2-9TJQKA])[cdhs]/gi) ?? [];
  if (tokens.join("").length !== text.replace(/\s+/g, "").length) throw new Error(`Cannot parse cards: "${text}"`);
  return tokens.map(parseCard);
}

export function cardCode(card: Card): string {
  return `${card.rank}${card.suit[0]}`;
}

export function cardsCode(cards: readonly Card[]): string {
  return cards.map(cardCode).join(" ");
}

export const sameCard = (a: Card, b: Card) => a.rank === b.rank && a.suit === b.suit;

export { RANKS, SUITS };
