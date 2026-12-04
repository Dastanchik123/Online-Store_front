// Русские названия ролей. Стандартные роли заданы здесь (совпадают с
// RoleSeeder), а названия ролей, созданных вручную, подгружаются из БД —
// но только для админа, т.к. /roles доступен лишь ему.
const DEFAULT_ROLE_LABELS: Record<string, string> = {
  admin: "Администратор",
  user: "Пользователь",
  manager: "Менеджер",
  cashier: "Кассир",
  purchaser: "Закупщик",
};

let loadStarted = false;

export const useRoleLabels = () => {
  const extraLabels = useState<Record<string, string>>("role-labels", () => ({}));
  const authStore = useAuthStore();
  const { getRoles } = usePermissions();

  if (import.meta.client && !loadStarted && authStore.isAdmin) {
    loadStarted = true;
    getRoles()
      .then((roles: any) => {
        const map: Record<string, string> = {};
        for (const r of roles || []) if (r?.name && r?.label) map[r.name] = r.label;
        extraLabels.value = map;
      })
      .catch(() => {
        loadStarted = false;
      });
  }

  const roleLabel = (role?: string | null) => {
    if (!role) return "—";
    return extraLabels.value[role] || DEFAULT_ROLE_LABELS[role] || role;
  };

  return { roleLabel };
};
