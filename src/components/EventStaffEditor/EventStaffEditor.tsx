'use client';
// Staff de un evento: agregar, cambiar la persona (reemplazo), cambiar sus roles
// y quitar. Lo usan el drawer del calendario y la página del evento. Siempre
// guarda employeeId + roleIds (Cobros de STAFF cuenta por id y el monto sale de
// los roles), nunca solo el texto que se ve. Ver utils/eventStaff.
import { useEffect, useState } from 'react';
import useSWR from 'swr';
import {
  ActionIcon,
  Box,
  Button,
  Group,
  Loader,
  Modal,
  Select,
  Stack,
  Text
} from '@mantine/core';
import { IconPencil, IconPlus, IconTrash } from '@tabler/icons-react';
import RoleMultiSelect from '@/components/StaffRoles/RoleMultiSelect';
import { preloadStaffRoles } from '@/hooks/useStaffRoles';
import useNotification from '@/hooks/useNotification';
import { useConfirm } from '@/components/ConfirmModal/useConfirm';
import {
  addStaffMember,
  editStaffMember,
  removeStaffMember,
  EventStaffMember
} from '@/utils/eventStaff';

type Employee = {
  _id: string;
  fullName: string;
  rol?: string;
  roleIds?: string[];
};

const employeesFetcher = async (url: string) => {
  const res = await fetch(url);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data?.error || 'Error al cargar el staff');
  return Array.isArray(data) ? data : (data.employees ?? []);
};

type Props = {
  // undefined = el evento cargado es el liviano (sin staff): no se deja editar,
  // porque guardar desde ahí pisaría el staff entero. El completo siempre trae
  // una lista (sanitizeEventForRole).
  staff: EventStaffMember[] | undefined;
  canEdit: boolean;
  // Guarda la lista completa nueva ({ _id, staff }). true = se guardó.
  onSave: (
    staff: EventStaffMember[],
    successMessage: string
  ) => Promise<boolean>;
  // 'list' = renglones compactos (drawer); 'page' = un poco más de aire
  variant?: 'list' | 'page';
  title?: React.ReactNode;
};

export default function EventStaffEditor({
  staff: staffProp,
  canEdit,
  onSave,
  variant = 'list',
  title
}: Props) {
  const notify = useNotification();
  const [confirm, confirmModal] = useConfirm();
  const loaded = Array.isArray(staffProp);
  const staff = staffProp ?? [];
  // Empleados y roles: se piden al montar (no al abrir el modal) y se comparten por SWR
  const { data: employees } = useSWR<Employee[]>(
    canEdit ? '/api/employees' : null,
    employeesFetcher,
    {
      revalidateOnFocus: false,
      dedupingInterval: 60_000
    }
  );
  useEffect(() => {
    if (canEdit) preloadStaffRoles();
  }, [canEdit]);

  const [opened, setOpened] = useState(false);
  const [editingIndex, setEditingIndex] = useState<number | null>(null);
  const [employeeId, setEmployeeId] = useState<string | null>(null);
  const [roleIds, setRoleIds] = useState<string[]>([]);
  const [rol, setRol] = useState('');
  const [saving, setSaving] = useState(false);

  const close = () => {
    setOpened(false);
    setEditingIndex(null);
    setEmployeeId(null);
    setRoleIds([]);
    setRol('');
  };

  const openAdd = () => {
    setEditingIndex(null);
    setEmployeeId(null);
    setRoleIds([]);
    setRol('');
    setOpened(true);
  };

  const openEdit = (index: number) => {
    const m = staff[index];
    setEditingIndex(index);
    setEmployeeId(m?.employeeId || null);
    setRoleIds(m?.roleIds ?? []);
    setRol(m?.rol === 'Sin rol' ? '' : m?.rol || '');
    setOpened(true);
  };

  const selectEmployee = (id: string | null) => {
    setEmployeeId(id);
    // Al agregar se precargan los roles del perfil; al reemplazar se conservan
    // los del renglón (la persona nueva hace el mismo trabajo)
    if (editingIndex === null) {
      const emp = employees?.find((e) => e._id === id);
      setRoleIds(emp?.roleIds ?? []);
      setRol(emp?.rol || '');
    }
  };

  const save = async () => {
    const employee = employees?.find((e) => e._id === employeeId);
    if (!employee) {
      notify({
        type: 'defaultError',
        message: 'Elegí a una persona del staff'
      });
      return;
    }
    const replacing =
      editingIndex !== null && staff[editingIndex]?.employeeId !== employee._id;
    const result =
      editingIndex === null
        ? addStaffMember(staff, employee, roleIds, rol.trim())
        : editStaffMember(staff, editingIndex, employee, roleIds, rol.trim());
    if (!result.ok) {
      notify({ type: 'defaultError', message: result.error });
      return;
    }
    setSaving(true);
    const ok = await onSave(
      result.staff,
      editingIndex === null
        ? 'Staff agregado'
        : replacing
          ? 'Staff reemplazado'
          : 'Staff actualizado'
    );
    setSaving(false);
    if (ok) close();
  };

  const remove = async (index: number) => {
    const ok = await confirm({
      title: '¿Quitar del staff?',
      message: `${staff[index]?.employeeName || 'Esta persona'} deja de estar en este evento (y en sus cobros, si no estaba pagado).`,
      confirmLabel: 'Quitar'
    });
    if (!ok) return;
    setSaving(true);
    await onSave(removeStaffMember(staff, index), 'Staff quitado');
    setSaving(false);
  };

  const employeeOptions = (employees ?? []).map((e) => ({
    value: e._id,
    label: `${e.fullName}${e.rol ? ` - ${e.rol}` : ''}`
  }));
  // Renglón viejo cuya persona no está en la lista (sin id o dada de baja)
  const current = editingIndex !== null ? staff[editingIndex] : null;
  const currentMissing =
    !!current && !employeeOptions.some((o) => o.value === current.employeeId);

  return (
    <Box>
      <Group justify='space-between' mb='sm'>
        {title ?? (
          <Text fw={700} size={variant === 'page' ? 'lg' : 'md'}>
            Staff
          </Text>
        )}
        {canEdit && loaded && (
          <Button
            variant='light'
            size='xs'
            leftSection={<IconPlus size={14} />}
            onClick={openAdd}
            disabled={saving}
          >
            Agregar
          </Button>
        )}
      </Group>

      {!loaded ? (
        <Group gap='xs'>
          <Loader size='xs' />
          <Text size='sm' c='dimmed'>
            Cargando staff…
          </Text>
        </Group>
      ) : staff.length > 0 ? (
        <Stack gap='xs'>
          {staff.map((member, index) => (
            <Group
              key={`${member.employeeId || 'sin-id'}-${index}`}
              justify='space-between'
              wrap='nowrap'
            >
              <Text size='sm' fw={500} style={{ minWidth: 0 }}>
                {member.employeeName} - {member.rol?.trim() || 'Sin rol'}
              </Text>
              {canEdit && (
                <Group gap={4} wrap='nowrap'>
                  <ActionIcon
                    variant='subtle'
                    aria-label='Cambiar persona o rol'
                    title='Cambiar persona o rol'
                    onClick={() => openEdit(index)}
                    disabled={saving}
                  >
                    <IconPencil size={16} />
                  </ActionIcon>
                  <ActionIcon
                    color='red'
                    variant='subtle'
                    aria-label='Quitar del staff'
                    title='Quitar del staff'
                    onClick={() => remove(index)}
                    disabled={saving}
                  >
                    <IconTrash size={16} />
                  </ActionIcon>
                </Group>
              )}
            </Group>
          ))}
        </Stack>
      ) : (
        <Text size='sm' c='dimmed'>
          No hay staff asignado
        </Text>
      )}

      <Modal
        opened={opened}
        onClose={close}
        title={
          editingIndex !== null
            ? `Staff: ${current?.employeeName ?? ''}`
            : 'Agregar staff'
        }
      >
        <Stack gap='md'>
          <Select
            label='Persona'
            description={
              editingIndex !== null
                ? 'Elegí otra para reemplazarla en este evento.'
                : undefined
            }
            placeholder={employees ? 'Elegir del staff' : 'Cargando staff…'}
            rightSection={employees ? undefined : <Loader size='xs' />}
            disabled={!employees}
            data={employeeOptions}
            value={employeeId}
            onChange={selectEmployee}
            searchable
            nothingFoundMessage='No se encontró'
            error={
              currentMissing && employeeId === (current?.employeeId || null)
                ? 'Esta persona no está en la lista de STAFF: elegí a quién corresponde'
                : undefined
            }
            comboboxProps={{ withinPortal: true }}
          />
          <RoleMultiSelect
            label='Rol en este evento'
            description='Uno o varios. Define el monto en Cobros STAFF.'
            value={roleIds}
            legacyText={rol}
            onChange={(ids, label) => {
              setRoleIds(ids);
              setRol(label);
            }}
          />
          <Group justify='flex-end'>
            <Button variant='light' onClick={close} disabled={saving}>
              Cancelar
            </Button>
            <Button onClick={save} loading={saving} disabled={!employees}>
              {editingIndex !== null ? 'Guardar' : 'Agregar'}
            </Button>
          </Group>
        </Stack>
      </Modal>
      {confirmModal}
    </Box>
  );
}
