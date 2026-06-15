/**
 * useSearchBarClearIcon Hook
 * 
 * Custom hook that manages the visibility of the clear icon in Searchbar components
 * on web platforms. Hides the clear icon when the search value is empty and shows it
 * when there's text.
 * 
 * Uses a singleton pattern to ensure only one set of event listeners exists globally,
 * preventing memory leaks and duplicate listeners.
 * 
 * Note: This hook is primarily for web platform compatibility with React Native Paper's
 * Searchbar component, which may not properly hide the clear icon on web.
 * 
 * @param value - The current search input value
 */
import { useEffect, useRef } from 'react';
import { Platform } from 'react-native';
export function useSearchBarClearIcon(value: string) {
  const timeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  
  useEffect(() => {
    if (Platform.OS === 'web' && typeof document !== 'undefined') {
      // Find all search bars and update their clear icon visibility
      const updateAllClearIcons = () => {
        const searchBars = document.querySelectorAll('[data-testid="search-bar"]');
        
        searchBars.forEach((searchBar) => {
          const input = searchBar as HTMLInputElement;
          const container = searchBar.closest('[data-testid="search-bar-container"]');
          
          if (container) {
            const clearIconContainer = container.querySelector('[data-testid="search-bar-clear-icon-container"]') as HTMLElement;
            if (clearIconContainer) {
              // Hide if empty, show if has text
              if (input.value === '') {
                clearIconContainer.style.display = 'none';
              } else {
                clearIconContainer.style.display = '';
              }
            }
          }
        });
      };
      
      // Clear any pending timeout
      if (timeoutRef.current) {
        clearTimeout(timeoutRef.current);
      }
      
      // Update after a small delay to ensure DOM is ready
      timeoutRef.current = setTimeout(updateAllClearIcons, 0);
      
      // Set up a single global listener (only if not already set up)
      if (!(window as any).__searchBarClearIconListener) {
        const handleInput = () => {
          updateAllClearIcons();
        };
        
        // Use capture phase to catch all input events
        document.addEventListener('input', handleInput, true);
        document.addEventListener('change', handleInput, true);
        
        (window as any).__searchBarClearIconListener = handleInput;
      }
      
      return () => {
        if (timeoutRef.current) {
          clearTimeout(timeoutRef.current);
        }
      };
    }
  }, [value]);
  
  // Also update immediately when value changes
  useEffect(() => {
    if (Platform.OS === 'web' && typeof document !== 'undefined') {
      const updateAllClearIcons = () => {
        const searchBars = document.querySelectorAll('[data-testid="search-bar"]');
        
        searchBars.forEach((searchBar) => {
          const input = searchBar as HTMLInputElement;
          const container = searchBar.closest('[data-testid="search-bar-container"]');
          
          if (container) {
            const clearIconContainer = container.querySelector('[data-testid="search-bar-clear-icon-container"]') as HTMLElement;
            if (clearIconContainer) {
              if (input.value === '') {
                clearIconContainer.style.display = 'none';
              } else {
                clearIconContainer.style.display = '';
              }
            }
          }
        });
      };
      
      // Small delay to ensure DOM is updated
      setTimeout(updateAllClearIcons, 0);
    }
  }, [value]);
}

