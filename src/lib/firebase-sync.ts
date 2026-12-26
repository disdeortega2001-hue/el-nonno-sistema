import { useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { collection, doc, limit, onSnapshot, query, where } from "firebase/firestore";
import { onAuthStateChanged } from "firebase/auth";
import type { Product } from "./db";
import { auth, db, handleFirestoreError, hasFirebaseConfig, OperationType } from "./firebase";
import {
  mapCategoryDoc,
  mapClientDoc,
  mapClosingDoc,
  mapEmployeeDoc,
  mapMovementDoc,
  mapPaymentDoc,
  mapProductCostDoc,
  mapProductDoc,
  mapPurchaseDoc,
  mapSalesDoc,
  mapSettingsDoc,
  mapSupplierDoc,
  mergeProductCosts,
  migrateLegacyProductCostsFirebase,
  setCanReadProductCosts,
} from "./firebase-db";

const BIZ_ID = "el-nonno";

/**
 * Attaches bounded Firestore onSnapshot listeners once auth is ready and active,
 * pushing real-time changes from any phone or computer directly into TanStack Query.
 * Restricted collections (product_costs, purchases, cash_closings) are only watched
 * for admin/empleado roles to match Firestore security rules.
 */
export function useFirebaseRealtimeSync(
  enabled: boolean,
  canReadEmployees = false,
  canReadRestrictedOps = false,
) {
  const qc = useQueryClient();
  const firebaseActive = hasFirebaseConfig();
  const [uid, setUid] = useState<string | null>(() =>
    firebaseActive ? (auth.currentUser?.uid ?? null) : null,
  );

  // Sync synchronously so route loaders fired after AppShell mount know whether to read costs
  setCanReadProductCosts(canReadRestrictedOps);

  useEffect(() => {
    if (!firebaseActive) return;
    setUid(auth.currentUser?.uid ?? null);
    return onAuthStateChanged(auth, (user) => {
      setUid(user?.uid ?? null);
    });
  }, [firebaseActive]);

  useEffect(() => {
    if (!firebaseActive || !enabled || !uid) return;

    const unsubs: (() => void)[] = [];
    let latestProducts: Product[] | null = null;
    let latestCostMap = new Map<string, number>();

    const publishProducts = () => {
      if (!latestProducts) return;
      qc.setQueryData(
        ["db", "products"],
        canReadRestrictedOps ? mergeProductCosts(latestProducts, latestCostMap) : latestProducts,
      );
    };

    unsubs.push(
      onSnapshot(
        doc(db, "settings", "main"),
        (snap) => {
          if (snap.exists()) {
            qc.setQueryData(["db", "settings"], mapSettingsDoc(snap.data()));
          }
        },
        (err) => {
          if (!auth.currentUser) return;
          handleFirestoreError(err, OperationType.GET, "settings/main");
        },
      ),
    );

    const watchCollection = <T>(
      colName: string,
      maxRows: number,
      mapFn: (id: string, data: Record<string, unknown>) => T,
      sortFn: (a: T, b: T) => number,
    ) => {
      const q = query(collection(db, colName), where("bizId", "==", BIZ_ID), limit(maxRows));
      unsubs.push(
        onSnapshot(
          q,
          (snap) => {
            const list = snap.docs
              .map((d) => mapFn(d.id, d.data() as Record<string, unknown>))
              .sort(sortFn);
            qc.setQueryData(["db", colName], list);
          },
          (err) => {
            if (!auth.currentUser) return;
            handleFirestoreError(err, OperationType.LIST, colName);
          },
        ),
      );
    };

    watchCollection(
      "categories",
      100,
      mapCategoryDoc,
      (a, b) => a.sort - b.sort || a.name.localeCompare(b.name),
    );

    const productsQuery = query(
      collection(db, "products"),
      where("bizId", "==", BIZ_ID),
      limit(1000),
    );
    unsubs.push(
      onSnapshot(
        productsQuery,
        (snap) => {
          latestProducts = snap.docs
            .map((d) => mapProductDoc(d.id, d.data() as Record<string, unknown>))
            .sort((a, b) => a.name.localeCompare(b.name));
          publishProducts();
          if (canReadRestrictedOps && latestProducts.some((p) => Number(p.cost) > 0)) {
            void migrateLegacyProductCostsFirebase();
          }
        },
        (err) => {
          if (!auth.currentUser) return;
          handleFirestoreError(err, OperationType.LIST, "products");
        },
      ),
    );

    if (canReadRestrictedOps) {
      const costsQuery = query(
        collection(db, "product_costs"),
        where("bizId", "==", BIZ_ID),
        limit(1000),
      );
      unsubs.push(
        onSnapshot(
          costsQuery,
          (snap) => {
            const nextMap = new Map<string, number>();
            for (const d of snap.docs) {
              const parsed = mapProductCostDoc(d.id, d.data() as Record<string, unknown>);
              nextMap.set(parsed.id, parsed.cost);
            }
            latestCostMap = nextMap;
            publishProducts();
          },
          (err) => {
            if (!auth.currentUser) return;
            handleFirestoreError(err, OperationType.LIST, "product_costs");
          },
        ),
      );
    }

    watchCollection("clients", 500, mapClientDoc, (a, b) => a.name.localeCompare(b.name));
    watchCollection("suppliers", 500, mapSupplierDoc, (a, b) => a.name.localeCompare(b.name));
    watchCollection("sales_docs", 500, mapSalesDoc, (a, b) =>
      b.created_at.localeCompare(a.created_at),
    );
    watchCollection("payments", 500, mapPaymentDoc, (a, b) =>
      b.created_at.localeCompare(a.created_at),
    );
    watchCollection("stock_movements", 500, mapMovementDoc, (a, b) =>
      b.created_at.localeCompare(a.created_at),
    );

    if (canReadRestrictedOps) {
      watchCollection("purchases", 500, mapPurchaseDoc, (a, b) =>
        b.created_at.localeCompare(a.created_at),
      );
      watchCollection("cash_closings", 200, mapClosingDoc, (a, b) => b.day.localeCompare(a.day));
    }

    if (canReadEmployees) {
      watchCollection("employees", 200, mapEmployeeDoc, (a, b) => a.name.localeCompare(b.name));
    }

    return () => {
      for (const unsub of unsubs) unsub();
    };
  }, [firebaseActive, enabled, canReadEmployees, canReadRestrictedOps, uid, qc]);
}
