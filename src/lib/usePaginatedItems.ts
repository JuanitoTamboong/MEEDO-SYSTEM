import { useState } from 'react';

export function usePaginatedItems<T>(
  items: readonly T[],
  resetKey: string,
  pageSize = 10
) {
  const [pageState, setPageState] = useState({ resetKey, page: 1 });
  const requestedPage = pageState.resetKey === resetKey ? pageState.page : 1;
  const pageCount = Math.max(1, Math.ceil(items.length / pageSize));
  const currentPage = Math.min(requestedPage, pageCount);

  return {
    items: items.slice((currentPage - 1) * pageSize, currentPage * pageSize),
    currentPage,
    pageCount,
    pageSize,
    setPage: (page: number) => {
      setPageState({
        resetKey,
        page: Math.max(1, Math.min(page, pageCount))
      });
    }
  };
}
