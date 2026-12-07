import { Text, View } from "@react-pdf/renderer";
import { styles } from "../styles";

export function Footer() {
  return (
    <>
      <View style={styles.footerRule} fixed />
      <Text style={styles.footerLeft} fixed>
        Azure Mind
      </Text>
      <Text style={styles.footerCenter} fixed>
        Confidential
      </Text>
      <Text
        style={styles.footerRight}
        fixed
        render={({ pageNumber, totalPages }) => {
          const p = Number.isFinite(pageNumber) ? Math.max(1, Math.floor(pageNumber)) : 1;
          const t = Number.isFinite(totalPages) ? Math.max(1, Math.floor(totalPages)) : 1;
          return `Page ${p} of ${t}`;
        }}
      />
    </>
  );
}
