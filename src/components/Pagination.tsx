import '../css/pagination.css';

interface PaginationProps {
  currentPage: number;
  pageCount: number;
  pageSize: number;
  totalItems: number;
  onPageChange: (page: number) => void;
}

export function Pagination({
  currentPage,
  pageCount,
  pageSize,
  totalItems,
  onPageChange
}: PaginationProps) {
  if (pageCount <= 1) return null;

  const firstItem = (currentPage - 1) * pageSize + 1;
  const lastItem = Math.min(currentPage * pageSize, totalItems);

  return (
    <nav className="meedo-pagination" aria-label="Pagination">
      <span className="meedo-pagination-summary">
        Showing {firstItem}–{lastItem} of {totalItems}
      </span>
      <div className="meedo-pagination-controls">
        <button
          type="button"
          onClick={() => onPageChange(currentPage - 1)}
          disabled={currentPage === 1}
          aria-label="Go to previous page"
        >
          <i className="fa-solid fa-chevron-left" aria-hidden="true"></i>
          <span>Previous</span>
        </button>
        <span className="meedo-pagination-page">Page {currentPage} of {pageCount}</span>
        <button
          type="button"
          onClick={() => onPageChange(currentPage + 1)}
          disabled={currentPage === pageCount}
          aria-label="Go to next page"
        >
          <span>Next</span>
          <i className="fa-solid fa-chevron-right" aria-hidden="true"></i>
        </button>
      </div>
    </nav>
  );
}
