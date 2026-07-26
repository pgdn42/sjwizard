import { useRef, useState, useEffect } from 'react';

export function MarqueeText({ text }: { text: string }) {
  const containerRef = useRef<HTMLSpanElement>(null);
  const textRef = useRef<HTMLSpanElement>(null);
  const [overflowDistance, setOverflowDistance] = useState(0);

  useEffect(() => {
    const checkOverflow = () => {
      if (containerRef.current && textRef.current) {
        // Calculate exactly how many pixels the text overflows
        const distance = textRef.current.scrollWidth - containerRef.current.clientWidth;
        setOverflowDistance(distance > 0 ? distance : 0);
      }
    };
    
    // Initial check
    checkOverflow();
    
    // Add resize listener to re-check if container resizes
    const observer = new ResizeObserver(() => checkOverflow());
    if (containerRef.current) {
      observer.observe(containerRef.current);
    }
    
    return () => {
      observer.disconnect();
    };
  }, [text]);

  const isOverflowing = overflowDistance > 0;

  return (
    <span 
      className={`marquee-container ${isOverflowing ? 'is-overflowing' : ''}`} 
      ref={containerRef}
      style={{ '--overflow-dist': `-${overflowDistance}px` } as React.CSSProperties}
    >
      <span className="marquee-text" ref={textRef}>{text}</span>
    </span>
  );
}
