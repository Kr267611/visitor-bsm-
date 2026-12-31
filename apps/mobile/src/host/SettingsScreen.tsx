import { ScrollView, StyleSheet } from 'react-native';
import { useAuth } from '../auth/AuthProvider';
import { Button, themed, Title } from '../ui/kit';

export function SettingsScreen() {
  const styles = useStyles();
  const { logout } = useAuth();

  return (
    <ScrollView contentContainerStyle={styles.page}>
      <Title>Settings</Title>
      <Button title="Log out" kind="plain" onPress={() => void logout()} />
    </ScrollView>
  );
}

const useStyles = themed((colors) =>
  StyleSheet.create({
    page: { padding: 16, gap: 12, backgroundColor: colors.bg },
  }),
);
