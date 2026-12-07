import { Text, View } from "@react-pdf/renderer";
import { styles } from "../styles";

export function FieldStack({
  label,
  value,
  compact = false,
}: {
  label: string;
  value: string;
  compact?: boolean;
}) {
  const safe = typeof value === "string" ? value : String(value ?? "");
  return (
    <View style={compact ? [styles.fieldStack, { marginBottom: 4 }] : styles.fieldStack}>
      <Text style={styles.fieldLabel}>{label}</Text>
      <Text style={styles.fieldValue}>{safe}</Text>
    </View>
  );
}
