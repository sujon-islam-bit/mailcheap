import Image from "next/image";
import { cn } from "@/lib/utils";

export default function AvatarNewsletter({ newsletter, size = 20, className }) {
	const radius = size >= 32 ? "rounded-lg" : "rounded-[5px]";

	// Files served by the app are resized to the avatar; remote ones are thumbnails already.
	const imageUrl = newsletter?.name === "The Algorithm AI" ? "/logos/algorithm-ai-email.png" : newsletter?.imageUrl;
	if (imageUrl) {
		return (
			<Image
				src={imageUrl}
				alt=""
				width={size}
				height={size}
				unoptimized={!imageUrl.startsWith("/")}
				className={cn(
					newsletter?.name === "The Algorithm AI" ? "shrink-0 bg-black object-contain outline -outline-offset-1 outline-foreground/10" : "shrink-0 object-cover outline -outline-offset-1 outline-foreground/10",
					radius,
					className
				)}
			/>
		);
	}

	return (
		<span
			aria-hidden="true"
			style={{ width: size, height: size, fontSize: Math.round(size * 0.45) }}
			className={cn(
				"grid shrink-0 place-items-center bg-muted font-semibold text-muted-foreground",
				radius,
				className
			)}
		>
			{newsletter?.name?.charAt(0).toUpperCase() || "?"}
		</span>
	);
}
