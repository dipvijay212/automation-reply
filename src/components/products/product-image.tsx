import { ImageIcon } from "lucide-react";
import Image from "next/image";

import { productImageUrl } from "@/lib/product-images/config";
import { cn } from "@/lib/utils/cn";
import type { PublishedProduct } from "@/lib/validations/shop";

/**
 * A published product's image for public pages: only uploads stored in
 * Cloudinary and tracked in `product_images`, for which an admin confirmed the
 * usage rights. Resized by Next.js Image Optimization (disable with
 * IMAGE_OPTIMIZATION=off).
 *
 * Fills its parent: give the parent a size or aspect ratio and `relative`.
 */
export function ProductImage({
  product,
  sizes = "(min-width: 1024px) 25vw, (min-width: 640px) 33vw, 50vw",
  eager = false,
  className,
}: {
  product: Pick<PublishedProduct, "name" | "image_path">;
  sizes?: string;
  /** For images visible without scrolling. All others load lazily. */
  eager?: boolean;
  className?: string;
}) {
  if (!product.image_path) {
    return (
      <div
        className={cn(
          "absolute inset-0 flex items-center justify-center bg-surface-muted text-muted",
          className,
        )}
      >
        <ImageIcon className="size-8" aria-hidden />
        <span className="sr-only">No image for {product.name}</span>
      </div>
    );
  }

  return (
    <Image
      src={productImageUrl(product.image_path)}
      alt={product.name}
      fill
      sizes={sizes}
      loading={eager ? "eager" : "lazy"}
      fetchPriority={eager ? "high" : "auto"}
      className={cn("object-contain", className)}
    />
  );
}
