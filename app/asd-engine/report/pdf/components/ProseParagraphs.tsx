import { Text, View } from "@react-pdf/renderer";
import { stripMarkdownAsterisks } from "@/lib/texlex-pdf-sanitize";
import { styles } from "../styles";
import { splitParagraphs } from "../utils";

type ProseParagraphsProps = {
  text: string;
  variant?: "body" | "boilerplate" | "cover";
  emptyLabel?: string;
};

export function ProseParagraphs({
  text,
  variant = "body",
  emptyLabel = "—",
}: ProseParagraphsProps) {
  const paragraphs = splitParagraphs(stripMarkdownAsterisks(text));
  const baseStyle =
    variant === "cover" ? styles.coverBody : variant === "boilerplate" ? styles.boilerplate : styles.body;
  const paragraphGap = variant === "cover" ? 4 : 8;

  if (!paragraphs.length) {
    return <Text style={baseStyle}>{emptyLabel}</Text>;
  }

  return (
    <View>
      {paragraphs.map((paragraph, index) => (
        <Text key={`p-${index}`} style={index < paragraphs.length - 1 ? [baseStyle, { marginBottom: paragraphGap }] : baseStyle}>
          {String(paragraph)}
        </Text>
      ))}
    </View>
  );
}
