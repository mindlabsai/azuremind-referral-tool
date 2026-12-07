import { Text, View } from "@react-pdf/renderer";
import { styles } from "../styles";

export function SectionHeading({ title, compact = false }: { title: string; compact?: boolean }) {
  return (
    <View
      minPresenceAhead={48}
      style={
        compact
          ? [styles.sectionHeadingWrap, { marginTop: 12, marginBottom: 6 }]
          : styles.sectionHeadingWrap
      }
    >
      <Text style={styles.sectionHeading}>{title}</Text>
    </View>
  );
}
