/**
 * Compute the windowed page numbers to show in a numbered pager, plus whether to
 * show leading/trailing ellipses. Presentation-only — pairs with TanStack's
 * `getPageCount()`. Mirrors the AdminCN template's helper.
 */

export interface UsePaginationParams {
  currentPage: number; // 1-based
  totalPages: number;
  paginationItemsToDisplay: number; // how many numbered items around the current page
}

export interface UsePaginationResult {
  pages: number[];
  showLeftEllipsis: boolean;
  showRightEllipsis: boolean;
}

export function usePagination({
  currentPage,
  totalPages,
  paginationItemsToDisplay,
}: UsePaginationParams): UsePaginationResult {
  const showLeftEllipsis =
    currentPage - Math.floor(paginationItemsToDisplay / 2) > 1;
  const showRightEllipsis =
    currentPage + Math.floor(paginationItemsToDisplay / 2) < totalPages;

  function calculatePaginationRange(): number[] {
    if (totalPages <= paginationItemsToDisplay) {
      // Few enough pages: show them all.
      return Array.from({ length: totalPages }, (_, i) => i + 1);
    }

    const half = Math.floor(paginationItemsToDisplay / 2);
    let start = Math.max(currentPage - half, 1);
    const end = Math.min(start + paginationItemsToDisplay - 1, totalPages);

    // Clamp the window when it runs off the right edge.
    if (end - start + 1 < paginationItemsToDisplay) {
      start = Math.max(end - paginationItemsToDisplay + 1, 1);
    }

    return Array.from({ length: end - start + 1 }, (_, i) => start + i);
  }

  return {
    pages: calculatePaginationRange(),
    showLeftEllipsis,
    showRightEllipsis,
  };
}
