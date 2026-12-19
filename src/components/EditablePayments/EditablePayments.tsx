'use client';
import { useDeganoCtx } from '@/context/DeganoContext';
import { keepFileLists } from '@/utils/eventFileAppend';
import useNotification from '@/hooks/useNotification';
import { Box, Button, Flex, Group, Input, Text, Divider, ActionIcon, FileButton, Modal, Stack } from '@mantine/core';
import { DatePickerInput } from '@mantine/dates';
import { IconCheck, IconTrash, IconPlus, IconUpload, IconFile, IconEye, IconX } from '@tabler/icons-react';
import React, { useState, useMemo, useEffect } from 'react';
import { formatPrice } from '@/utils/priceUtils';
import { usePermissions } from '@/hooks/usePermissions';
import ProtectedAction from '@/components/ProtectedAction/ProtectedAction';
import { BudgetAnnex, BudgetFile } from '@/context/types';
import { IconPencil } from '@tabler/icons-react';
import GenerateReciboButton from '@/components/RemitoRecibo/GenerateReciboButton';
import { safeReciboName } from '@/utils/reciboName';
import { openS3File } from '@/utils/s3Utils';
import { parseMoney, paymentRemaining, paymentTotal, revOf } from '@/utils/eventPayment';
import { SETTLE_LABEL, settleEvent, todayAr } from '@/utils/eventPaymentClient';
import { mergeAnnexEdit, savePaymentWithRetry } from '@/utils/eventPaymentSave';

const MAX_FILE_SIZE_MB = 10;
const MAX_FILE_SIZE_BYTES = MAX_FILE_SIZE_MB * 1024 * 1024;
const MAX_BUDGET_FILES = 10;

const getCleanFileName = (url: string) => {
  const parts = url.split('/');
  const fileName = parts[parts.length - 1];
  return fileName.length > 22 ? decodeURIComponent(fileName.slice(22)) : decodeURIComponent(fileName);
};

// Archivos de presupuesto guardados (compat: eventos viejos con un solo budgetFileUrl)
const budgetFilesOf = (p: any): BudgetFile[] =>
  p?.budgetFiles ||
  (p?.budgetFileUrl ? [{ id: 'legacy', url: p.budgetFileUrl, fileName: getCleanFileName(p.budgetFileUrl), uploadedAt: '' }] : []);

// Sube un archivo de presupuesto a S3 (URL firmada). Tira error si algo falla:
// nunca se guarda en el evento la URL de un archivo que no se subió.
async function uploadBudgetFile(body: Blob, fileName: string, fileType: string): Promise<string> {
  const res = await fetch('/api/uploadToS3', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ fileName, fileType, bucket: 'budgets' })
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.signedUrl || !data.url) throw new Error(data.error || `No se pudo subir "${fileName}"`);
  const put = await fetch(data.signedUrl, { method: 'PUT', headers: { 'Content-Type': fileType }, body });
  if (!put.ok) throw new Error(`No se pudo subir "${fileName}"`);
  return data.url;
}

// Un cambio que ya no se puede aplicar (ej. editar un pago que borraron en otro lado)
class PaymentOpError extends Error {}

const EditablePayments = () => {
  const { selectedEvent, setSelectedEvent, setLoading, updateEventInList } = useDeganoCtx();
  const notify = useNotification();
  const { can, permissions, isAdmin } = usePermissions();

  const [isEditing, setIsEditing] = useState(false);
  const [editedTotalToPay, setEditedTotalToPay] = useState(
    selectedEvent?.payment.totalToPay || ''
  );
  // Estado para nuevos pagos (inputs temporales)
  const [newPayments, setNewPayments] = useState<any[]>([]);
  // Estado para edición de pagos existentes
  const [editingPaymentId, setEditingPaymentId] = useState<string | null>(null);
  const [editedPaymentAmount, setEditedPaymentAmount] = useState('');
  const [editedPaymentDate, setEditedPaymentDate] = useState<Date | null>(null);
  const [editedPaymentDescription, setEditedPaymentDescription] = useState('');
  // Estado para editar el Adelanto (pago inicial / upfrontAmount)
  const [editingUpfront, setEditingUpfront] = useState(false);
  const [editedUpfrontAmount, setEditedUpfrontAmount] = useState('');
  const [editedUpfrontDate, setEditedUpfrontDate] = useState<Date | null>(null);
  const [editedUpfrontDescription, setEditedUpfrontDescription] = useState('');

  // Estado para anexos
  const [annexes, setAnnexes] = useState<BudgetAnnex[]>(
    selectedEvent?.payment?.annexes || []
  );
  const [hasAnnexChanges, setHasAnnexChanges] = useState(false);

  // Estado para archivos de presupuesto (con compat layer para eventos viejos)
  const [budgetFiles, setBudgetFiles] = useState<BudgetFile[]>(
    selectedEvent?.payment?.budgetFiles || (selectedEvent?.payment?.budgetFileUrl
      ? [{ id: 'legacy', url: selectedEvent.payment.budgetFileUrl, fileName: getCleanFileName(selectedEvent.payment.budgetFileUrl), uploadedAt: '' }]
      : [])
  );
  const [uploading, setUploading] = useState(false);

  // Sincronizar estado cuando cambia el evento seleccionado
  useEffect(() => {
    if (selectedEvent) {
      setAnnexes(selectedEvent.payment?.annexes || []);
      setBudgetFiles(selectedEvent.payment?.budgetFiles || (selectedEvent.payment?.budgetFileUrl
        ? [{ id: 'legacy', url: selectedEvent.payment.budgetFileUrl, fileName: getCleanFileName(selectedEvent.payment.budgetFileUrl), uploadedAt: '' }]
        : []));
      setHasAnnexChanges(false);
    }
  }, [selectedEvent]);

  // Función para limpiar el formato y obtener solo números
  const parseFormattedNumber = (value: string): string => {
    const digits = value.replace(/[^0-9]/g, '');
    if (!digits) return '';
    return digits;
  };

  // Función para formatear número mientras se escribe
  const formatNumberInput = (value: string): string => {
    const digits = value.replace(/[^0-9]/g, '');
    if (!digits) return '';
    const formatted = new Intl.NumberFormat('es-AR').format(Number(digits));
    return `$ ${formatted}`;
  };

  // Parsea el valor del DatePickerInput ("YYYY-MM-DD" o Date) como fecha LOCAL.
  // Evita que new Date("YYYY-MM-DD") lo interprete como UTC y corra un día
  // hacia atrás (Argentina es UTC-3).
  const parseLocalDate = (val: any): Date | null => {
    if (!val) return null;
    return typeof val === 'string' ? new Date(`${val}T00:00:00`) : new Date(val);
  };

  // Funciones para manejar anexos
  const addAnnex = () => {
    const newAnnexes = [
      ...annexes,
      {
        id: Math.random().toString(36).slice(2, 11),
        description: '',
        amount: ''
      }
    ];
    setAnnexes(newAnnexes);
    setHasAnnexChanges(true);
  };

  const updateAnnex = (id: string, field: 'description' | 'amount', value: string) => {
    const processedValue = field === 'amount' ? formatNumberInput(value) : value;
    const newAnnexes = annexes.map(a =>
      a.id === id ? { ...a, [field]: processedValue } : a
    );
    setAnnexes(newAnnexes);
    setHasAnnexChanges(true);
  };

  const removeAnnex = (id: string) => {
    const newAnnexes = annexes.filter(a => a.id !== id);
    setAnnexes(newAnnexes);
    setHasAnnexChanges(true);
  };

  const saveAnnexes = async () => {
    // Limpiar los montos formateados antes de guardar
    const cleanedAnnexes = annexes.map(a => ({
      ...a,
      amount: parseFormattedNumber(a.amount)
    }));

    // Solo los cambios del usuario sobre lo guardado (si otra pestaña agregó un anexo, queda)
    const baseAnnexes = (selectedEvent?.payment?.annexes || []) as BudgetAnnex[];
    if (await savePayment((p) => ({ ...p, annexes: mergeAnnexEdit(baseAnnexes, cleanedAnnexes, p.annexes || []) }))) {
      setHasAnnexChanges(false);
    }
  };

  // Funciones para manejar archivos de presupuesto
  const handleUploadBudgetFiles = async (files: File[]) => {
    if (!files.length) return;

    if (budgetFiles.length + files.length > MAX_BUDGET_FILES) {
      notify({ type: 'defaultError', message: `Máximo ${MAX_BUDGET_FILES} archivos permitidos.` });
      return;
    }

    const oversizedFile = files.find(f => f.size > MAX_FILE_SIZE_BYTES);
    if (oversizedFile) {
      notify({ type: 'defaultError', message: `"${oversizedFile.name}" supera el límite de ${MAX_FILE_SIZE_MB} MB.` });
      return;
    }

    setUploading(true);
    try {
      const uploadedFiles: BudgetFile[] = [];

      for (const file of files) {
        const url = await uploadBudgetFile(file, file.name, file.type);
        uploadedFiles.push({
          id: Math.random().toString(36).slice(2, 11),
          url,
          fileName: file.name,
          uploadedAt: new Date().toISOString()
        });
      }

      // Se AGREGAN a los guardados (si otro cambió la lista mientras tanto, no se pisa)
      await savePayment((p) => {
        const saved = budgetFilesOf(p);
        if (saved.length + uploadedFiles.length > MAX_BUDGET_FILES) {
          throw new PaymentOpError(`Máximo ${MAX_BUDGET_FILES} archivos: ya se cargaron otros mientras tanto.`);
        }
        return { ...p, budgetFiles: [...saved, ...uploadedFiles] };
      });
    } catch (error: any) {
      console.error('Error uploading files:', error);
      notify({ type: 'defaultError', message: error?.message || 'Error al subir archivo(s)' });
    } finally {
      setUploading(false);
    }
  };

  const handleDeleteBudgetFile = async (fileToDelete: BudgetFile) => {
    // Optimista: sacar el archivo de la UI al instante (feedback inmediato)
    const before = budgetFiles;
    setBudgetFiles(budgetFiles.filter((f) => f.id !== fileToDelete.id));

    // Primero sacarlo del evento; recién si se guardó, borrarlo de S3 (si falla lo
    // primero, el archivo no se pierde y vuelve a la lista)
    const ok = await savePayment((p) => ({ ...p, budgetFiles: budgetFilesOf(p).filter((f) => f.id !== fileToDelete.id) }));
    if (!ok) {
      setBudgetFiles(before);
      return;
    }
    // Fire-and-forget: si falla, solo queda el objeto huérfano en S3
    fetch('/api/deleteFromS3', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url: fileToDelete.url, bucket: 'budgets' })
    }).catch((error) => console.error('Error deleting from S3:', error));
  };

  // Calcular el costo total de renta del equipamiento
  const rentalCost = useMemo(() => {
    return selectedEvent?.equipment.reduce(
      (total, equipment) => total + (equipment.rentalPrice || 0),
      0
    ) || 0;
  }, [selectedEvent?.equipment]);
  // Trae el evento guardado (después de un conflicto de versión)
  const fetchFreshEvent = async () => {
    if (!selectedEvent?._id) return null;
    try {
      const res = await fetch(`/api/getEvent?id=${selectedEvent._id}`, { cache: 'no-store' });
      const data = await res.json().catch(() => ({}));
      return res.ok && data.event ? data.event : null;
    } catch (e) {
      console.error('[EditablePayments] recargar evento', e);
      return null;
    }
  };
  const reloadEvent = async () => {
    const fresh = await fetchFreshEvent();
    if (fresh) setSelectedEvent((prev: any) => keepFileLists(fresh, prev));
  };

  // Guarda SOLO los pagos (regla 10), con su versión. `op` es EL CAMBIO (agregar
  // este pago, cambiar los anexos…): si los pagos cambiaron mientras tanto (otra
  // pestaña, otro admin, "Saldar total" desde Estadísticas) se vuelve a aplicar
  // sobre lo último guardado, sin pisar nada (utils/eventPaymentSave). true = guardado.
  const savePayment = async (op: (payment: any) => any): Promise<boolean> => {
    if (!selectedEvent?._id) return false;
    setLoading(true);
    notify({ loading: true });
    try {
      const r = await savePaymentWithRetry({
        base: selectedEvent,
        op,
        put: async (body) => {
          const res = await fetch(`/api/updateEvent?id=${new Date().toISOString()}`, {
            method: 'PUT',
            cache: 'no-store',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body)
          });
          return { status: res.status, data: await res.json().catch(() => ({})) };
        },
        fetchFresh: fetchFreshEvent,
        onFresh: (fresh) => setSelectedEvent((prev: any) => keepFileLists(fresh, prev))
      });
      if (!r.ok) {
        notify({ type: 'defaultError', message: r.error });
        return false;
      }
      notify();
      if (r.event) {
        // Conserva archivos y videos que la respuesta no trae (ver keepFileLists)
        setSelectedEvent((prev: any) => keepFileLists(r.event, prev));
        updateEventInList(r.event);
      } else {
        await reloadEvent();
      }
      return true;
    } catch (error: any) {
      // Sin conexión o un cambio que ya no se puede aplicar: se avisa, nada queda colgado
      console.error('[EditablePayments] guardar', error);
      notify({
        type: 'defaultError',
        message: error instanceof PaymentOpError ? error.message : 'Sin conexión: no se guardó. Volvé a intentar.'
      });
      return false;
    } finally {
      setLoading(false);
    }
  };

  // "Saldar total": un pago por lo que falta (mismo botón que la ventana Falta cobrar)
  const [settleOpen, setSettleOpen] = useState(false);
  const [settleDay, setSettleDay] = useState<Date | null>(null);
  const [settling, setSettling] = useState(false);
  const settleRemaining = paymentRemaining(selectedEvent?.payment);
  const openSettle = () => {
    const [y, m, d] = todayAr().split('-').map(Number);
    setSettleDay(new Date(y, m - 1, d));
    setSettleOpen(true);
  };
  const doSettle = async () => {
    if (!selectedEvent?._id || !settleDay) return;
    const day = `${settleDay.getFullYear()}-${String(settleDay.getMonth() + 1).padStart(2, '0')}-${String(settleDay.getDate()).padStart(2, '0')}`;
    setSettling(true);
    const out = await settleEvent({ eventId: selectedEvent._id, expected: settleRemaining, date: day, paymentRev: revOf(selectedEvent) });
    setSettling(false);
    if (!out.ok) {
      if (out.conflict) await reloadEvent();
      // Ya no tiene saldo: no hay nada que confirmar
      if (out.code === 'nothing_pending') setSettleOpen(false);
      notify({ type: 'defaultError', message: out.error });
      return;
    }
    setSettleOpen(false);
    const updated = { ...selectedEvent, payment: out.data.payment, paymentRev: out.data.paymentRev };
    setSelectedEvent((prev: any) => (prev ? { ...prev, payment: out.data.payment, paymentRev: out.data.paymentRev } : prev));
    updateEventInList(updated);
    notify({ message: 'Pago registrado: el evento quedó pagado' });
  };

  // Sube un Recibo generado a S3 y lo agrega a los archivos del evento,
  // numerado por evento (Recibo 1, Recibo 2, ...) para diferenciar cuál es el más nuevo.
  const saveGeneratedPdf = async (blob: Blob, cliente: string) => {
    if (budgetFiles.length >= MAX_BUDGET_FILES) {
      notify({
        type: 'defaultError',
        message: `Máximo ${MAX_BUDGET_FILES} archivos. No se guardó el recibo.`
      });
      return;
    }
    // El número NO va en el nombre: se calcula dinámicamente al mostrar (por
    // orden de creación), así al borrar uno el resto se renumera solo.
    const fecha = new Date().toLocaleDateString('es-AR').replace(/\//g, '-');
    // El nombre se escribe libre: se limpia para el nombre del archivo en S3
    const fileName = `Recibo - ${safeReciboName(cliente)} - ${fecha}.pdf`;
    try {
      const url = await uploadBudgetFile(blob, fileName, 'application/pdf');

      const newFile: BudgetFile = {
        id: Math.random().toString(36).slice(2, 11),
        url,
        fileName,
        uploadedAt: new Date().toISOString()
      };
      await savePayment((p) => {
        const saved = budgetFilesOf(p);
        if (saved.length >= MAX_BUDGET_FILES) {
          throw new PaymentOpError(`Máximo ${MAX_BUDGET_FILES} archivos. No se guardó el recibo.`);
        }
        return { ...p, budgetFiles: [...saved, newFile] };
      });
    } catch (error: any) {
      console.error('Error guardando recibo en el evento:', error);
      notify({ type: 'defaultError', message: error?.message || 'No se pudo guardar el recibo en el evento' });
    }
  };

  const handleEdit = async () => {
    if (isEditing) {
      const numericValue = parseFormattedNumber(editedTotalToPay.toString());
      // Sale de edición solo si se guardó (si no, lo tipeado queda para reintentar)
      if (!(await savePayment((p) => ({ ...p, totalToPay: numericValue })))) return;
    } else {
      // Al empezar a editar, formatear el valor actual
      const currentValue = selectedEvent?.payment.totalToPay || '';
      setEditedTotalToPay(formatNumberInput(currentValue.toString()));
    }
    setIsEditing(!isEditing);
  };

  const handleTotalToPayChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const formattedValue = formatNumberInput(e.target.value);
    setEditedTotalToPay(formattedValue);
  };

  // Funciones para NUEVOS pagos
  const addPayment = () => {
    setNewPayments([
      ...newPayments,
      {
        id: Math.random().toString(36).slice(2, 11),
        amount: '',
        date: new Date(),
        description: ''
      }
    ]);
  };

  const updateNewPayment = (id: string, field: 'amount' | 'date' | 'description', value: any) => {
    let processedValue = value;
    if (field === 'amount') {
      processedValue = formatNumberInput(value);
    }
    const updatedPayments = newPayments.map((payment) =>
      payment.id === id ? { ...payment, [field]: processedValue } : payment
    );
    setNewPayments(updatedPayments);
  };

  const removeNewPayment = (id: string) => {
    setNewPayments(newPayments.filter((p) => p.id !== id));
  };

  const saveNewPayment = async (paymentId: string) => {
    const paymentToSave = newPayments.find(p => p.id === paymentId);
    if (!paymentToSave) return;

    const cleanedPayment = {
      ...paymentToSave,
      amount: parseFormattedNumber(paymentToSave.amount || '')
    };

    const ok = await savePayment((p) => ({ ...p, subsequentPayments: [...(p.subsequentPayments || []), cleanedPayment] }));
    // Solo si se guardó: si no, lo tipeado sigue en pantalla para reintentar
    if (ok) setNewPayments((list) => list.filter((x) => x.id !== paymentId));
  };

  // Funciones para EDITAR pagos existentes
  const startEditingPayment = (payment: any) => {
    setEditingPaymentId(payment.id);
    setEditedPaymentAmount(formatNumberInput(payment.amount?.toString() || ''));
    setEditedPaymentDate(new Date(payment.date));
    setEditedPaymentDescription(payment.description || '');
  };

  const cancelEditingPayment = () => {
    setEditingPaymentId(null);
    setEditedPaymentAmount('');
    setEditedPaymentDate(null);
    setEditedPaymentDescription('');
  };

  const saveEditedPayment = async () => {
    if (!editingPaymentId) return;

    const id = editingPaymentId;
    const changes = {
      amount: parseFormattedNumber(editedPaymentAmount),
      date: editedPaymentDate,
      description: editedPaymentDescription.trim()
    };
    const ok = await savePayment((pay) => {
      const list = pay.subsequentPayments || [];
      if (!list.some((x: any) => x.id === id)) throw new PaymentOpError('Ese pago ya no está: lo borraron en otro lado.');
      return { ...pay, subsequentPayments: list.map((x: any) => (x.id === id ? { ...x, ...changes } : x)) };
    });
    if (ok) cancelEditingPayment();
  };

  const deleteExistingPayment = async (paymentId: string) => {
    await savePayment((pay) => ({ ...pay, subsequentPayments: (pay.subsequentPayments || []).filter((x: any) => x.id !== paymentId) }));
  };

  // ── Editar / eliminar el Adelanto (pago inicial) ──
  const startEditingUpfront = () => {
    setEditingUpfront(true);
    setEditedUpfrontAmount(
      formatNumberInput(selectedEvent?.payment.upfrontAmount?.toString() || '')
    );
    setEditedUpfrontDate(
      selectedEvent?.payment.partialPaymentDate
        ? new Date(selectedEvent.payment.partialPaymentDate)
        : null
    );
    setEditedUpfrontDescription(selectedEvent?.payment.upfrontDescription || '');
  };

  const cancelEditingUpfront = () => {
    setEditingUpfront(false);
    setEditedUpfrontAmount('');
    setEditedUpfrontDate(null);
    setEditedUpfrontDescription('');
  };

  const saveEditedUpfront = async () => {
    const changes = {
      upfrontAmount: parseFormattedNumber(editedUpfrontAmount),
      upfrontDescription: editedUpfrontDescription.trim(),
      ...(editedUpfrontDate ? { partialPaymentDate: editedUpfrontDate } : {})
    };
    if (await savePayment((p) => ({ ...p, ...changes }))) cancelEditingUpfront();
  };

  const deleteUpfront = async () => {
    await savePayment((p) => ({ ...p, upfrontAmount: '' }));
  };

  // Misma cuenta que Estadísticas y el servidor (utils/eventPayment)
  const totalBudget = paymentTotal(selectedEvent?.payment);

  // Collect all payments in order
  const allPayments: { amount: number; label: string; id?: string; date?: any; raw?: any }[] = [];
  if (selectedEvent?.payment?.upfrontAmount) {
    const date = selectedEvent.payment.partialPaymentDate
      ? new Date(selectedEvent.payment.partialPaymentDate).toLocaleDateString('es-AR', { day: '2-digit', month: '2-digit' })
      : '';
    allPayments.push({
      amount: parseMoney(selectedEvent.payment.upfrontAmount),
      label: `Adelanto${date ? ` ${date}` : ''}${selectedEvent.payment.upfrontDescription ? ` - (${selectedEvent.payment.upfrontDescription})` : ''}`,
      id: '__upfront__'
    });
  }
  if (selectedEvent?.payment?.subsequentPayments) {
    selectedEvent.payment.subsequentPayments.forEach((p: any) => {
      const date = p.date
        ? new Date(p.date).toLocaleDateString('es-AR', { day: '2-digit', month: '2-digit' })
        : '';
      allPayments.push({
        amount: parseMoney(p.amount),
        label: `${p.description || 'Pago'}${date ? ` ${date}` : ''}`,
        id: p.id,
        date: p.date,
        raw: p
      });
    });
  }

  const sumOfPayments = allPayments.reduce((sum, p) => sum + p.amount, 0);
  const remainingPayment = totalBudget - sumOfPayments;

  // Numeración dinámica de recibos guardados: por orden de creación (uploadedAt).
  // Al borrar uno, el resto se renumera solo (el que era 3 pasa a 2, etc.).
  const reciboNumberById: Record<string, number> = {};
  [...budgetFiles]
    .filter((f) => /^Recibo /i.test(f.fileName))
    .sort((a, b) => (a.uploadedAt || '').localeCompare(b.uploadedAt || ''))
    .forEach((f, i) => {
      reciboNumberById[f.id] = i + 1;
    });

  if (!selectedEvent) return null;

  return (
    <>
      {/* Costo de Renta del Equipamiento */}
      <Box
        mb='16px'
        pt='md'
        p='12px'
        style={{
          borderRadius: '8px',
          border: '1px solid rgba(255, 255, 255, 0.3)',
          backgroundColor: 'rgba(255, 255, 255, 0.05)'
        }}
      >
        <Text fw={600} size='sm' mb='4px' c='dimmed'>
          Costo de Renta (Equipamiento)
        </Text>
        <Text fw={700} size='lg'>
          {formatPrice(rentalCost)}
        </Text>
      </Box>

      {/* PRESUPUESTO BASE + ANEXOS */}
      <Box
        mb='16px'
        p='10px'
        style={{
          borderRadius: '6px',
          border: 'solid 1px white'
        }}
      >
        <Text fw={600} mb='8px'>
          Presupuesto
        </Text>

        {/* Presupuesto inicial editable */}
        <Flex gap='8px' align='center' mb='xs'>
          {isEditing ? (
            <Input
              type='text'
              value={editedTotalToPay}
              onChange={handleTotalToPayChange}
              placeholder='$ 0'
              style={{ width: '180px' }}
              autoComplete='off'
            />
          ) : (
            <Text size='sm'>
              {formatPrice(parseMoney(selectedEvent?.payment?.totalToPay))} - Presupuesto inicial
            </Text>
          )}
          <ProtectedAction requiredPermission='canViewPayments'>
            <Button size='xs' variant='light' onClick={handleEdit}>
              {isEditing ? 'Guardar' : 'Editar'}
            </Button>
          </ProtectedAction>
        </Flex>

        {/* Anexos existentes guardados en el evento */}
        {selectedEvent?.payment?.annexes && selectedEvent.payment.annexes.length > 0 && !hasAnnexChanges && (
          <>
            {selectedEvent.payment.annexes.map((annex: BudgetAnnex, idx: number) => (
              <Flex key={annex.id || idx} gap='sm' mb='xs' align='center'>
                <Text size='sm' style={{ flex: 1 }}>
                  {formatPrice(parseMoney(annex.amount))} - {annex.description}
                </Text>
                {can('canEditPayments') && (
                  <ActionIcon
                    color='red'
                    variant='light'
                    size='sm'
                    onClick={() => {
                      const existingAnnexes = selectedEvent.payment.annexes?.map(a => ({
                        ...a,
                        amount: formatNumberInput(a.amount.toString())
                      })) || [];
                      const filteredAnnexes = existingAnnexes.filter(a => a.id !== annex.id);
                      setAnnexes(filteredAnnexes);
                      setHasAnnexChanges(true);
                    }}
                  >
                    <IconTrash size={16} />
                  </ActionIcon>
                )}
              </Flex>
            ))}
          </>
        )}

        {/* Anexos en edición */}
        {hasAnnexChanges && annexes.map((annex) => (
          <Group key={annex.id} gap='sm' mb='sm' align='center'>
            <Input
              placeholder='Descripción del anexo'
              value={annex.description}
              onChange={(e) => updateAnnex(annex.id, 'description', e.target.value)}
              style={{ flex: 1 }}
              disabled={!can('canEditPayments')}
              autoComplete='off'
            />
            <Input
              placeholder='Monto ($)'
              value={annex.amount}
              onChange={(e) => updateAnnex(annex.id, 'amount', e.target.value)}
              style={{ width: '150px' }}
              disabled={!can('canEditPayments')}
              autoComplete='off'
            />
            <ActionIcon color='red' variant='light' onClick={() => removeAnnex(annex.id)}>
              <IconTrash size={16} />
            </ActionIcon>
          </Group>
        ))}

        <Group gap='sm' mb='sm'>
          {can('canEditPayments') && (
            <Button variant='light' size='xs' leftSection={<IconPlus size={14} />} onClick={() => {
              if (!hasAnnexChanges && selectedEvent?.payment?.annexes) {
                const existingAnnexes = selectedEvent.payment.annexes.map(a => ({
                  ...a,
                  amount: formatNumberInput(a.amount.toString())
                }));
                setAnnexes(existingAnnexes);
                setHasAnnexChanges(true);
              }
              addAnnex();
            }}>
              Agregar anexo
            </Button>
          )}
          {hasAnnexChanges && (
            <Button variant='filled' size='xs' color='green' leftSection={<IconCheck size={14} />} onClick={saveAnnexes}>
              Guardar anexos
            </Button>
          )}
        </Group>

        {/* Línea + Total (base + anexos) */}
        <Divider variant='dashed' size='sm' my='xs' style={{ borderColor: '#C9C9C9' }} />
        <Text size='sm' fw={600} mb='xs'>
          {formatPrice(totalBudget)}
        </Text>

        {/* Pagos como negativos con saldo progresivo */}
        {(() => {
          let runningBalance = totalBudget;
          return (
            <>
              {/* Pago Inicial */}
              {selectedEvent?.payment?.upfrontAmount && (
                <>
                  {editingUpfront ? (
                    <Group gap='sm' mb={4}>
                      <Input
                        type='text'
                        placeholder='$ 0'
                        value={editedUpfrontAmount}
                        onChange={(e) =>
                          setEditedUpfrontAmount(formatNumberInput(e.target.value))
                        }
                        style={{ width: '150px' }}
                        autoComplete='off'
                      />
                      <Input
                        type='text'
                        placeholder='Concepto / info extra'
                        value={editedUpfrontDescription}
                        onChange={(e) =>
                          setEditedUpfrontDescription(e.target.value)
                        }
                        style={{ width: '220px' }}
                        autoComplete='off'
                      />
                      <DatePickerInput
                        placeholder='Fecha'
                        value={editedUpfrontDate}
                        onChange={(val: any) =>
                          setEditedUpfrontDate(parseLocalDate(val))
                        }
                        valueFormat='DD/MM/YYYY'
                        style={{ width: '150px' }}
                      />
                      <ActionIcon color='green' variant='light' onClick={saveEditedUpfront}>
                        <IconCheck size={16} />
                      </ActionIcon>
                      <ActionIcon color='gray' variant='light' onClick={cancelEditingUpfront}>
                        <IconX size={16} />
                      </ActionIcon>
                    </Group>
                  ) : (
                    <Flex gap='8px' align='center' mb={4}>
                      <Text size='sm' c='red'>
                        -{formatPrice(parseMoney(selectedEvent.payment.upfrontAmount))} - (Adelanto{selectedEvent.payment.partialPaymentDate ? ` ${new Date(selectedEvent.payment.partialPaymentDate).toLocaleDateString('es-AR', { day: '2-digit', month: '2-digit' })}` : ''}){selectedEvent.payment.upfrontDescription ? ` - (${selectedEvent.payment.upfrontDescription})` : ''}
                      </Text>
                      {can('canEditPayments') && (
                        <ActionIcon
                          color='blue'
                          variant='subtle'
                          size='sm'
                          onClick={startEditingUpfront}
                          title='Editar adelanto'
                        >
                          <IconPencil size={14} />
                        </ActionIcon>
                      )}
                      {can('canDeletePayments') && (
                        <ActionIcon
                          color='red'
                          variant='subtle'
                          size='sm'
                          onClick={deleteUpfront}
                          title='Eliminar adelanto'
                        >
                          <IconTrash size={14} />
                        </ActionIcon>
                      )}
                    </Flex>
                  )}
                  {(() => { runningBalance -= parseMoney(selectedEvent.payment.upfrontAmount); return null; })()}
                  <Divider variant='dashed' size='sm' my='xs' style={{ borderColor: '#C9C9C9' }} />
                  <Text size='sm' fw={selectedEvent.payment.subsequentPayments?.length ? 400 : 600} mb={4}>
                    {formatPrice(runningBalance)}
                  </Text>
                </>
              )}

              {/* Pagos parciales existentes */}
              {selectedEvent.payment.subsequentPayments?.map((payment: any, idx: number) => {
                runningBalance -= parseMoney(payment.amount);
                const isLast = idx === (selectedEvent.payment.subsequentPayments?.length || 0) - 1;
                return (
                  <Box key={payment.id} my='xs'>
                    {editingPaymentId === payment.id ? (
                      <Group gap='sm'>
                        <Input
                          type='text'
                          placeholder='Concepto (ej. 30% del evento)'
                          value={editedPaymentDescription}
                          onChange={(e) => setEditedPaymentDescription(e.target.value)}
                          style={{ flex: 1, minWidth: '160px' }}
                          autoComplete='off'
                        />
                        <Input
                          type='text'
                          placeholder='$ 0'
                          value={editedPaymentAmount}
                          onChange={(e) => setEditedPaymentAmount(formatNumberInput(e.target.value))}
                          style={{ width: '150px' }}
                          autoComplete='off'
                        />
                        <DatePickerInput
                          placeholder='Fecha de pago'
                          value={editedPaymentDate}
                          onChange={(val: any) => setEditedPaymentDate(parseLocalDate(val))}
                          valueFormat='DD/MM/YYYY'
                          style={{ width: '150px' }}
                        />
                        <ActionIcon color='green' variant='light' onClick={saveEditedPayment}>
                          <IconCheck size={16} />
                        </ActionIcon>
                        <ActionIcon color='gray' variant='light' onClick={cancelEditingPayment}>
                          <IconX size={16} />
                        </ActionIcon>
                      </Group>
                    ) : (
                      <Flex gap='8px' align='center'>
                        <Text size='sm' c='red'>
                          -{formatPrice(parseMoney(payment.amount))} - ({payment.description || 'Pago'}{payment.date ? ` ${new Date(payment.date).toLocaleDateString('es-AR', { day: '2-digit', month: '2-digit' })}` : ''})
                        </Text>
                        {can('canEditPayments') && (
                          <ActionIcon color='blue' variant='subtle' size='sm' onClick={() => startEditingPayment(payment)}>
                            <IconPencil size={14} />
                          </ActionIcon>
                        )}
                        {can('canDeletePayments') && (
                          <ActionIcon color='red' variant='subtle' size='sm' onClick={() => deleteExistingPayment(payment.id)}>
                            <IconTrash size={14} />
                          </ActionIcon>
                        )}
                      </Flex>
                    )}
                    <Divider variant='dashed' size='sm' my='xs' style={{ borderColor: '#C9C9C9' }} />
                    <Text size='sm' fw={isLast ? 600 : 400} mb={4}>
                      {formatPrice(runningBalance)}
                    </Text>
                  </Box>
                );
              })}
            </>
          );
        })()}

        {/* Nuevos pagos (inputs temporales) */}
        {newPayments.map((payment) => (
          <Box key={payment.id} my='sm'>
            <Text fw={600} size='sm' mb='4px'>
              Nuevo pago
            </Text>
            <Group gap='sm'>
              <Input
                type='text'
                placeholder='Concepto (ej. 30% del evento)'
                value={payment.description || ''}
                onChange={(e) =>
                  updateNewPayment(payment.id, 'description', e.target.value)
                }
                style={{ flex: 1, minWidth: '160px' }}
                disabled={!can('canEditPayments')}
                autoComplete='off'
              />
              <Input
                type='text'
                placeholder='$ 0'
                value={payment.amount}
                onChange={(e) =>
                  updateNewPayment(payment.id, 'amount', e.target.value)
                }
                style={{ width: '150px' }}
                disabled={!can('canEditPayments')}
                autoComplete='off'
              />
              <DatePickerInput
                placeholder='Fecha de pago'
                value={payment.date ? new Date(payment.date) : null}
                onChange={(val: any) =>
                  updateNewPayment(payment.id, 'date', parseLocalDate(val))
                }
                valueFormat='DD/MM/YYYY'
                style={{ width: '150px' }}
                disabled={!can('canEditPayments')}
              />
              {can('canDeletePayments') && (
                <ActionIcon
                  color='red'
                  variant='light'
                  onClick={() => removeNewPayment(payment.id)}
                >
                  <IconTrash size={16} />
                </ActionIcon>
              )}
              {can('canCreatePayments') && (
                <ActionIcon
                  color='green'
                  variant='light'
                  onClick={() => saveNewPayment(payment.id)}
                >
                  <IconCheck size={16} />
                </ActionIcon>
              )}
            </Group>
          </Box>
        ))}

        {/* Botón agregar pago */}
        {!newPayments.length && (
          <Box mt='md'>
            <ProtectedAction requiredPermission='canViewPayments'>
              <Group gap='xs'>
                <Button variant='light' size='xs' leftSection={<IconPlus size={14} />} onClick={addPayment}>
                  Agregar pago
                </Button>
                {can('canCreatePayments') && settleRemaining > 0 && (
                  <Button variant='filled' size='xs' leftSection={<IconCheck size={14} />} onClick={openSettle}>
                    {SETTLE_LABEL}
                  </Button>
                )}
              </Group>
            </ProtectedAction>
          </Box>
        )}
      </Box>

      {/* SECCIÓN DE ARCHIVOS DE PRESUPUESTO (solo admin) */}
      {isAdmin && (
        <>
          <Divider my='md' />
          <Text fw={600} mb='sm'>Archivos de presupuesto</Text>

          {budgetFiles.map((file) => (
            <Group key={file.id} mb='xs'>
              <IconFile size={20} />
              <Text size='sm' style={{ flex: 1 }}>
                {reciboNumberById[file.id]
                  ? file.fileName.replace(
                      /^Recibo/i,
                      `Recibo N° ${reciboNumberById[file.id]}`
                    )
                  : file.fileName}
              </Text>
              <ActionIcon
                color='blue'
                variant='light'
                onClick={() => openS3File(file.url)}
              >
                <IconEye size={16} />
              </ActionIcon>
              <ActionIcon color='red' variant='light' onClick={() => handleDeleteBudgetFile(file)}>
                <IconTrash size={16} />
              </ActionIcon>
            </Group>
          ))}

          {budgetFiles.length < MAX_BUDGET_FILES && (
            <FileButton onChange={handleUploadBudgetFiles} accept='image/*,.pdf' multiple>
              {(props) => (
                <Button
                  {...props}
                  variant='light'
                  leftSection={<IconUpload size={16} />}
                  loading={uploading}
                >
                  Subir archivo{budgetFiles.length > 0 ? 's' : ''}
                </Button>
              )}
            </FileButton>
          )}

          {budgetFiles.length > 0 && (
            <Text size='xs' c='dimmed' mt='xs'>
              {budgetFiles.length}/{MAX_BUDGET_FILES} archivos (máx. {MAX_FILE_SIZE_MB} MB c/u)
            </Text>
          )}

          {/* Documentos: Recibo (solo admin). El Remito vive en la sección de equipamiento. */}
          <Divider my='md' />
          <Text fw={600} mb='sm'>Documentos</Text>
          <Group>
            {selectedEvent && (
              <GenerateReciboButton event={selectedEvent} onSave={saveGeneratedPdf} />
            )}
          </Group>
        </>
      )}
      <Modal opened={settleOpen} onClose={() => !settling && setSettleOpen(false)} title={SETTLE_LABEL} centered>
        <Stack gap='sm'>
          <Text size='sm'>
            Se registra un pago de <b>{formatPrice(Math.ceil(settleRemaining))}</b> (lo que falta) y el evento queda pagado.
          </Text>
          <DatePickerInput
            label='Fecha del pago'
            value={settleDay}
            onChange={(val: any) => setSettleDay(parseLocalDate(val))}
            valueFormat='DD/MM/YYYY'
            maxDate={new Date()}
          />
          <Group justify='flex-end' gap='xs'>
            <Button variant='default' onClick={() => setSettleOpen(false)} disabled={settling}>
              Volver
            </Button>
            <Button onClick={doSettle} loading={settling} disabled={!settleDay}>
              Registrar pago
            </Button>
          </Group>
        </Stack>
      </Modal>
    </>
  );
};

export default EditablePayments;
