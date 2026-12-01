import { useState, useCallback, useEffect } from 'react';
import { useParams } from 'react-router';
import { Card, Rule } from '@mcteamster/white-core';
import { sanitiseCard } from './data';
import { dbManager } from './indexedDB';
import { getRegion, getServerUrl } from './clients';

export interface DeckEditorState {
  cards: Card[];
  rules?: Rule[];
  name: string;
  modified: boolean;
}

export const useDeckEditor = () => {
  const { deckId, timestamp } = useParams<{ deckId?: string; timestamp?: string }>();
  const storageKey = (deckId && timestamp) ? `deckEditor_${deckId}_${timestamp}` : 'deckEditor_currentDeck';
  
  const [deck, setDeck] = useState<DeckEditorState>(() => {
    return {
      cards: [],
      name: 'New Deck',
      modified: false
    };
  });

  const [isLoaded, setIsLoaded] = useState(false);

  // Load from IndexedDB or server on mount
  useEffect(() => {
    const loadDeck = async () => {
      // Try IndexedDB first
      try {
        const savedDeck = await dbManager.get(storageKey) as DeckEditorState | null;
        if (savedDeck) {
          // If it's a multiplayer deck (has deckId) and the cache is empty, re-fetch from server
          if (deckId && savedDeck.cards.length === 0) {
            // Don't use empty cached deck for multiplayer - fall through to fetch
          } else {
            setDeck(savedDeck);
            setIsLoaded(true);
            return;
          }
        }
      } catch (error) {
        console.warn('Failed to load deck from IndexedDB:', error);
      }
      
      // If not in IndexedDB and deckId exists, fetch from server
      if (deckId) {
        try {
          const region = getRegion(deckId);
          const serverUrl = getServerUrl(region);
          const response = await fetch(`${serverUrl}/export/${deckId}`);
          if (response.ok) {
            const rawData = await response.text();
            const cardsData = JSON.parse(decodeURI(atob(rawData)));
            const parsed = cardsData;
            const rawCards = Array.isArray(parsed) ? parsed : (parsed.cards ?? []);
            const rawRules = !Array.isArray(parsed) && Array.isArray(parsed.rules) ? parsed.rules.map((r: Pick<Rule, 'id' | 'text' | 'timestamp'>) => ({
              id: r.id,
              text: r.text,
              timestamp: r.timestamp,
              playerID: '', // ownership stripped on export
            })) : undefined;
            const cards = rawCards.map((card: unknown, index: number) => {
              const sanitized = sanitiseCard(card);
              sanitized.id = index + 1;
              return sanitized;
            });
            const loadedDeck = {
              cards,
              rules: rawRules,
              name: `Deck from ${deckId}`,
              modified: false
            };
            setDeck(loadedDeck);
            // Save to IndexedDB for future loads
            dbManager.set(storageKey, loadedDeck).catch(error => {
              console.warn('Failed to save deck to IndexedDB:', error);
            });
            setIsLoaded(true);
            return;
          }
        } catch (error) {
          console.error('Failed to load deck from server:', error);
        }
      }
      setIsLoaded(true);
    };
    loadDeck();
  }, [deckId, timestamp, storageKey]);

  // Save to IndexedDB whenever deck changes
  const updateDeck = useCallback(async (newDeck: DeckEditorState | ((prev: DeckEditorState) => DeckEditorState)) => {
    setDeck(prev => {
      const updatedDeck = typeof newDeck === 'function' ? newDeck(prev) : newDeck;
      
      // Save to IndexedDB asynchronously
      dbManager.set(storageKey, updatedDeck).catch(error => {
        console.warn('Failed to save deck to IndexedDB:', error);
      });
      return updatedDeck;
    });
  }, [storageKey]);

  const createNewDeck = useCallback(() => {
    const newDeck = {
      cards: [],
      name: 'New Deck',
      modified: false
    };
    updateDeck(newDeck);
  }, [updateDeck]);

  const loadDeckFromFile = useCallback((file: File) => {
    return new Promise<void>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = (e) => {
        try {
          const html = e.target?.result as string;
          
          // Extract JSON data from HTML file
          const match = html.match(/const rawData =\s*'([^']+)'/);
          if (!match) {
            throw new Error('Invalid deck file format');
          }
          
          const rawData = match[1];
          const cardsData = JSON.parse(decodeURI(atob(rawData)));
          
          // Sanitize and process cards
          const cards = cardsData.map((card: unknown, index: number) => {
            const sanitized = sanitiseCard(card);
            sanitized.id = index + 1;
            sanitized.location = (card as Record<string, unknown>)?.location as string || 'deck';
            return sanitized;
          });

          const newDeck = {
            cards,
            name: file.name.replace(/\.[^/.]+$/, '') || 'Loaded Deck',
            modified: false
          };
          updateDeck(newDeck);
          
          resolve();
        } catch (error) {
          reject(error);
        }
      };
      reader.onerror = () => reject(new Error('Failed to read file'));
      reader.readAsText(file);
    });
  }, [updateDeck]);

  const addCard = useCallback((card: Omit<Card, 'id'>) => {
    updateDeck(prev => {
      const maxId = prev.cards.length > 0 ? Math.max(...prev.cards.map(c => c.id)) : 0;
      return {
        ...prev,
        cards: [...prev.cards, { ...card, id: maxId + 1 }]
      };
    });
  }, [updateDeck]);

  const updateCard = useCallback((id: number, updates: Partial<Card>) => {
    updateDeck(prev => ({
      ...prev,
      cards: prev.cards.map(card => 
        card.id === id ? { ...card, ...updates } : card
      )
    }));
  }, [updateDeck]);

  const deleteCard = useCallback((id: number) => {
    updateDeck(prev => ({
      ...prev,
      cards: prev.cards.filter(card => card.id !== id)
    }));
  }, [updateDeck]);

  const duplicateDeck = useCallback(() => {
    updateDeck(prev => ({
      ...prev,
      name: `${prev.name} (Copy)`
    }));
  }, [updateDeck]);

  return {
    deck,
    isLoaded,
    createNewDeck,
    loadDeckFromFile,
    addCard,
    updateCard,
    deleteCard,
    duplicateDeck,
    updateDeck,
    setDeckName: (name: string) => updateDeck(prev => ({ ...prev, name }))
  };
};
